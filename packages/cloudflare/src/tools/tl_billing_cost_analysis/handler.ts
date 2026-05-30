// ─── Imports ─────────────────────────────────────────────────────

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import { BillingCostAnalysisInput } from "./schema.js";
void BillingCostAnalysisInput;
import type {
  BillingCostAnalysisParams,
  BillingProfile,
  UsageItem,
  RawSubscription,
  SubscriptionItem,
  AccountProfile,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchBillingProfile(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<BillingProfile | null>> {
  return ctx.provider.get<BillingProfile | null>(`/accounts/${accountId}/billing/profile`);
}

async function fetchPaygoUsage(
  ctx: ToolContext<CloudflareClient>,
  params: BillingCostAnalysisParams,
): Promise<CloudflareResponse<UsageItem[] | null>> {
  const queryParams: Record<string, string> = {};
  if (params.billing_period_start) queryParams.from = params.billing_period_start;
  if (params.billing_period_end) queryParams.to = params.billing_period_end;
  return ctx.provider.get<UsageItem[] | null>(
    `/accounts/${params.account_id}/billing/usage/paygo`,
    queryParams,
  );
}

async function fetchSubscriptions(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<RawSubscription[] | null>> {
  return ctx.provider.get<RawSubscription[] | null>(`/accounts/${accountId}/subscriptions`);
}

async function fetchAccountProfile(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<AccountProfile | null>> {
  return ctx.provider.get<AccountProfile | null>(`/accounts/${accountId}/profile`);
}

// ─── Transform helpers ────────────────────────────────────────────

function extractSubscriptions(raw: RawSubscription[]): SubscriptionItem[] {
  return raw.map((item) => ({
    id: item.id,
    product_name: item.product?.name ?? "Unknown",
    rate_plan_name: item.rate_plan?.name ?? "Unknown",
    state: item.state,
    price: item.price,
    currency: item.currency,
  }));
}

function computeUsageTotal(items: UsageItem[]): number {
  const raw = items.reduce((sum, item) => sum + item.projected_cost, 0);
  return Math.round(raw * 100) / 100;
}

// ─── Output helpers ───────────────────────────────────────────────

function buildBillingProfileSection(profile: BillingProfile): string {
  return [
    "## Billing Profile",
    `ID: ${profile.id}`,
    `Name: ${profile.name}`,
    `Currency: ${profile.currency}`,
    `Last Updated: ${profile.last_updated}`,
    `Payment Type: ${profile.payment_info?.type ?? "Unknown"}`,
  ].join("\n");
}

function buildAccountSettingsSection(profile: AccountProfile | null): string {
  if (!profile) {
    return "## Account Settings\nUnavailable";
  }
  return [
    "## Account Settings",
    `Account Name: ${profile.name}`,
    `Account Type: ${profile.type}`,
    `Created: ${profile.created_on}`,
    `Enforce 2FA: ${String(profile.settings?.enforce_twofactor ?? false)}`,
    `Custom NS by Default: ${String(profile.settings?.use_account_custom_ns_by_default ?? false)}`,
  ].join("\n");
}

function buildHints(
  usageTotal: number,
  usageSorted: UsageItem[],
  subscriptions: SubscriptionItem[],
  usageItems: UsageItem[],
  accountProfile: AccountProfile | null,
  currency: string,
  degraded: string[],
): string[] {
  const hints: string[] = [
    "The billing profile endpoint (/accounts/{account_id}/billing/profile) is marked deprecated in the Cloudflare API; field availability may change in future API versions.",
    "Pay-as-you-go usage reflects costs accumulated in the current billing period at the time of the request.",
    "Subscription price is the recurring fixed charge; projected_cost in usage breakdown covers variable/metered usage on top of subscriptions.",
    "Per-zone cost attribution is not available; usage data is aggregated at account level only.",
  ];

  if (usageTotal > 0 && usageSorted.length > 0) {
    const top = usageSorted[0]!;
    hints.push(
      `Top cost driver: ${top.product_name} at ${top.projected_cost} ${currency} (period: ${top.period?.started_on} to ${top.period?.ended_on})`,
    );
  }
  if (subscriptions.length === 0) {
    hints.push("No active subscriptions found for this account. All charges may be pay-as-you-go.");
  }
  if (usageItems.length === 0) {
    hints.push(
      "No pay-as-you-go usage data returned. The account may be on a subscription-only plan or the billing period has no usage.",
    );
  }
  if (accountProfile === null) {
    hints.push("Account profile data unavailable. Account type and settings could not be retrieved.");
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const billingCostAnalysisHandler = async (
  rawParams: BillingCostAnalysisParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as BillingCostAnalysisParams;

  // ── Step 1: Fetch data ──────────────────────────────────────
  const [r1, r2, r3, r4] = await Promise.allSettled([
    fetchBillingProfile(ctx, params.account_id),
    fetchPaygoUsage(ctx, params),
    fetchSubscriptions(ctx, params.account_id),
    fetchAccountProfile(ctx, params.account_id),
  ]);

  if (r1.status === "rejected") throw noDataError("Account", "billing profile");
  if (r2.status === "rejected") throw noDataError("Account", "usage data");

  const billingProfile = r1.value.result;
  if (!billingProfile) throw noDataError("Account", "billing profile");

  const degraded: string[] = [];
  const rawUsageItems = r2.value.result ?? [];
  const rawSubscriptions = r3.status === "fulfilled" ? (r3.value.result ?? []) : [];
  const accountProfile = r4.status === "fulfilled" ? (r4.value.result ?? null) : null;

  if (r3.status === "rejected") degraded.push("Subscriptions");
  if (r4.status === "rejected") degraded.push("AccountProfile");

  // ── Step 2: Transform ───────────────────────────────────────
  const usageItems: UsageItem[] = rawUsageItems;
  const usageSorted = [...usageItems].sort((a, b) => {
    if (b.projected_cost !== a.projected_cost) return b.projected_cost - a.projected_cost;
    return a.product_name.localeCompare(b.product_name);
  });
  const usageTotal = computeUsageTotal(usageItems);
  const subscriptions = extractSubscriptions(rawSubscriptions);
  const currency = billingProfile.currency ?? "USD";

  // ── Step 3: Format output ───────────────────────────────────
  const maxUsage = getMaxResults("concise");
  const totalUsage = usageSorted.length;
  const shownUsage = usageSorted.slice(0, maxUsage);

  const usageRows: Record<string, string>[] = shownUsage.map((item) => ({
    "Product": item.product_name,
    "Type": item.type,
    "Unit": item.unit,
    "Quantity": String(item.quantity),
    "Projected Cost": item.projected_cost.toFixed(2),
  }));

  const subsRows: Record<string, string>[] = subscriptions.map((sub) => ({
    "ID": sub.id,
    "Product": sub.product_name,
    "Rate Plan": sub.rate_plan_name,
    "State": sub.state,
    "Price": sub.price.toFixed(2),
    "Currency": sub.currency,
  }));

  const contextLine = `Billing analysis for account ${params.account_id}: ${usageItems.length} usage categories, total projected cost ${usageTotal.toFixed(2)} ${currency}`;
  const billingSection = buildBillingProfileSection(billingProfile);
  const usageTable =
    usageRows.length > 0
      ? formatCSV(
          ["Product", "Type", "Unit", "Quantity", "Projected Cost"],
          usageRows,
        )
      : "No usage data for the selected period.";
  const subsTable =
    subsRows.length > 0
      ? formatCSV(
          ["ID", "Product", "Rate Plan", "State", "Price", "Currency"],
          subsRows,
        )
      : "No active subscriptions.";
  const settingsSection = buildAccountSettingsSection(accountProfile);

  const content = [
    contextLine,
    "",
    billingSection,
    "",
    "## Pay-as-You-Go Usage Breakdown",
    usageTable,
    "",
    "## Subscriptions",
    subsTable,
    "",
    settingsSection,
  ].join("\n");

  const budget = getTokenBudget("concise", ctx.env);
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, totalUsage, shownUsage.length, 0,
  );

  // ── Step 4: Hints ───────────────────────────────────────────
  const hints = buildHints(
    usageTotal,
    usageSorted,
    subscriptions,
    usageItems,
    accountProfile,
    currency,
    degraded,
  );

  // ── Step 5: Return ─────────────────────────────────────────
  return { content: trimmed, hints, pagination };
};

// Re-export schema for registry use
export { BillingCostAnalysisInput };
