import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import { MonetizationHealthCheckInput } from "./schema.js";
import type {
  MonetizationHealthCheckParams,
  ZoneEligibilityItem,
  StripeApiResult,
  AccountApiResult,
  ZoneConfigApiResult,
  AccountContext,
  EligibilitySummary,
  HealthReport,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchPayPerCrawlZones(
  ctx: ToolContext<CloudflareClient>,
  params: MonetizationHealthCheckParams,
): Promise<CloudflareResponse<ZoneEligibilityItem[]>> {
  return ctx.provider.post<ZoneEligibilityItem[]>(
    `/accounts/${params.account_id}/pay-per-crawl/zones_can_be_enabled/query`,
    { zone_ids: params.zone_ids } as Record<string, unknown>,
  );
}

async function fetchStripeConfig(
  ctx: ToolContext<CloudflareClient>,
  params: MonetizationHealthCheckParams,
): Promise<CloudflareResponse<StripeApiResult>> {
  return ctx.provider.get<StripeApiResult>(
    `/accounts/${params.account_id}/pay-per-crawl/publisher/stripe`,
  );
}

async function fetchAccount(
  ctx: ToolContext<CloudflareClient>,
  params: MonetizationHealthCheckParams,
): Promise<CloudflareResponse<AccountApiResult>> {
  return ctx.provider.get<AccountApiResult>(`/accounts/${params.account_id}`);
}

async function fetchZoneConfig(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<CloudflareResponse<ZoneConfigApiResult>> {
  return ctx.provider.get<ZoneConfigApiResult>(
    `/zones/${zoneId}/pay-per-crawl/configuration`,
  );
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeEligibilitySummary(zones: ZoneEligibilityItem[]): EligibilitySummary {
  return {
    eligible_count: zones.filter((z) => z.can_be_enabled).length,
    ineligible_count: zones.filter((z) => !z.can_be_enabled).length,
    total_count: zones.length,
  };
}

function computeGaps(
  stripeConfigured: boolean,
  zones: ZoneEligibilityItem[],
  zoneConfig: ZoneConfigApiResult | null,
): string[] {
  const gaps: string[] = [];
  if (!stripeConfigured) {
    gaps.push(
      "Publisher Stripe billing not configured \u2014 no revenue can be collected until billing is set up",
    );
  }
  for (const entry of zones) {
    if (entry.can_be_enabled && (!zoneConfig || !zoneConfig.enabled)) {
      gaps.push(
        `Zone ${entry.zone_id} is eligible for pay-per-crawl but is not currently enabled`,
      );
    }
  }
  if (zoneConfig !== null && zoneConfig.price_per_crawl === 0) {
    gaps.push(
      `Zone ${zoneConfig.zone_id} has price_per_crawl set to 0 \u2014 verify pricing configuration before enabling`,
    );
  }
  return gaps;
}

// ─── Format helpers ──────────────────────────────────────────────

function formatStripeSection(configured: boolean, result: StripeApiResult | null): string {
  const lines = [
    `Configured: ${configured ? "Yes" : "No"}`,
    `Status: ${result?.status ?? "N/A"}`,
    `Customer ID: ${result?.stripe_customer_id ?? "N/A"}`,
    `Subscription ID: ${result?.stripe_subscription_id ?? "N/A"}`,
  ];
  return `## Publisher Stripe Configuration\n${lines.join("\n")}`;
}

function formatAccountSection(account: AccountContext): string {
  const lines = [
    `Account ID: ${account.id}`,
    `Name: ${account.name}`,
    `Type: ${account.type}`,
    `Created On: ${account.created_on ?? "N/A"}`,
  ];
  return `## Account Billing Standing\n${lines.join("\n")}`;
}

function formatZoneConfigSection(zoneConfig: ZoneConfigApiResult | null): string {
  if (!zoneConfig) {
    return "## Zone Pay-Per-Crawl Configuration\nNo zone configuration found.";
  }
  const lines = [
    `Zone ID: ${zoneConfig.zone_id}`,
    `Enabled: ${String(zoneConfig.enabled)}`,
    `Price Per Crawl: ${String(zoneConfig.price_per_crawl)}`,
    `Currency: ${zoneConfig.currency}`,
    `Created At: ${zoneConfig.created_at}`,
    `Updated At: ${zoneConfig.updated_at}`,
  ];
  return `## Zone Pay-Per-Crawl Configuration\n${lines.join("\n")}`;
}

function buildContent(
  params: MonetizationHealthCheckParams,
  shownItems: ZoneEligibilityItem[],
  healthReport: HealthReport,
  stripeResult: StripeApiResult | null,
): string {
  const tableRows: Record<string, string>[] = shownItems.map((z) => ({
    "Zone ID": z.zone_id,
    "Can Be Enabled": String(z.can_be_enabled),
    "Reason": z.reason,
  }));
  const tableCsv = formatCSV(
    ["Zone ID", "Can Be Enabled", "Reason"],
    tableRows,
  );
  const stripeStatus = healthReport.stripe.status ?? "not configured";
  const { eligible_count, total_count } = healthReport.eligibility_summary;
  const contextLine = `Monetization health report for account ${params.account_id} \u2014 ${eligible_count}/${total_count} zones eligible, Stripe: ${stripeStatus}`;
  const gapsSection =
    healthReport.gaps.length > 0
      ? `## Configuration Gaps\n${healthReport.gaps.map((g) => `- ${g}`).join("\n")}`
      : "## Configuration Gaps\nNo configuration gaps identified.";
  return [
    contextLine,
    "",
    "## Zone Eligibility Status",
    tableCsv,
    "",
    formatStripeSection(healthReport.stripe.configured, stripeResult),
    "",
    formatAccountSection(healthReport.account),
    "",
    formatZoneConfigSection(healthReport.zone_config),
    "",
    gapsSection,
  ].join("\n");
}

function buildHints(report: HealthReport): string[] {
  const hints: string[] = [
    "Zone eligibility indicates whether a zone CAN be enabled for pay-per-crawl, not whether it IS currently enabled. Check the Zone Pay-Per-Crawl Configuration section for active enablement status.",
    "Stripe publisher configuration must be complete before any zones can generate revenue. Missing Stripe config blocks all monetization regardless of zone eligibility.",
    "Revenue attribution per zone is not available via the Cloudflare API. Manual correlation with Stripe billing data is required for per-zone revenue analysis.",
  ];
  if (report.eligibility_summary.eligible_count === 0) {
    hints.push(
      "No zones are eligible for pay-per-crawl. Verify zone requirements are met and check account standing.",
    );
  }
  if (!report.stripe.configured) {
    hints.push(
      "Publisher Stripe billing is not configured for this account. Complete Stripe setup before enabling zones for pay-per-crawl.",
    );
  }
  if (report.gaps.length > 0) {
    hints.push(
      `${report.gaps.length} configuration gap(s) identified. Review the Configuration Gaps section for remediation steps.`,
    );
  }
  if (report.eligibility_summary.eligible_count > 0 && !report.stripe.configured) {
    hints.push(
      `${report.eligibility_summary.eligible_count} zone(s) are eligible but Stripe billing is not set up \u2014 no revenue will be collected until billing is configured.`,
    );
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const monetizationHealthCheckHandler = async (
  rawParams: MonetizationHealthCheckParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as MonetizationHealthCheckParams;

  // Step 1: Fetch c1 (CRITICAL — errors propagate)
  const c1Response = await fetchPayPerCrawlZones(ctx, params);
  const zoneEligibility: ZoneEligibilityItem[] = c1Response.result ?? [];

  // Step 2: Fetch c2, c3, c4 in parallel
  const targetZoneId =
    params.zone_id ?? (params.zone_ids.length > 0 ? params.zone_ids[0] : undefined);
  const c4Promise: Promise<CloudflareResponse<ZoneConfigApiResult> | null> = targetZoneId
    ? fetchZoneConfig(ctx, targetZoneId)
    : Promise.resolve(null);
  const [r2Raw, r3Raw, r4Raw] = await Promise.allSettled([
    fetchStripeConfig(ctx, params),
    fetchAccount(ctx, params),
    c4Promise,
  ]);
  const r2 = r2Raw as PromiseSettledResult<CloudflareResponse<StripeApiResult>>;
  const r3 = r3Raw as PromiseSettledResult<CloudflareResponse<AccountApiResult>>;
  const r4 = r4Raw as PromiseSettledResult<CloudflareResponse<ZoneConfigApiResult> | null>;

  // Step 3: Extract results (t2, t3, t4)
  const stripeResult: StripeApiResult | null =
    r2.status === "fulfilled" ? r2.value.result : null;
  const stripeConfigured = r2.status === "fulfilled" && stripeResult !== null;
  const accountApiResult: AccountApiResult | null =
    r3.status === "fulfilled" ? r3.value.result : null;
  const accountContext: AccountContext = accountApiResult ?? {
    id: params.account_id,
    name: "Unknown",
    type: "Unknown",
    created_on: null,
  };
  const zoneConfigRaw = r4.status === "fulfilled" ? r4.value : null;
  const zoneConfig: ZoneConfigApiResult | null =
    zoneConfigRaw !== null ? zoneConfigRaw?.result ?? null : null;

  // Step 4: Compute (t5, t6)
  const eligibilitySummary = computeEligibilitySummary(zoneEligibility);
  zoneEligibility.sort((a, b) => {
    if (a.can_be_enabled !== b.can_be_enabled) return a.can_be_enabled ? -1 : 1;
    return a.zone_id.localeCompare(b.zone_id);
  });
  const gaps = computeGaps(stripeConfigured, zoneEligibility, zoneConfig);

  // Step 5: Merge health report (t7)
  const healthReport: HealthReport = {
    account: accountContext,
    stripe: {
      configured: stripeConfigured,
      status: stripeResult?.status ?? null,
      customer_id: stripeResult?.stripe_customer_id ?? null,
      subscription_id: stripeResult?.stripe_subscription_id ?? null,
    },
    zone_eligibility: zoneEligibility,
    zone_config: zoneConfig,
    eligibility_summary: eligibilitySummary,
    gaps,
  };

  // Step 6: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = zoneEligibility.length;
  const shownItems = zoneEligibility.slice(0, maxResults);
  const fullContent = buildContent(params, shownItems, healthReport, stripeResult);
  const { content: trimmed, pagination } = enforceTokenBudget(
    fullContent, budget, total, shownItems.length, 0,
  );

  // Step 7: Hints
  const hints = buildHints(healthReport);

  return { content: trimmed, hints, pagination };
};

// Suppress unused import warning — schema is consumed by server registration
void MonetizationHealthCheckInput;
