import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { SubscriptionPauseVerifierInput } from "./schema.js";
import type {
  SubscriptionPauseVerifierParams,
  SubscriptionResponse,
  CustomerIdentity,
  VerificationResult,
  SubscriptionItemEnriched,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/stripe-output.js";
import { noDataError, validateRequiredString} from "../../adapter/stripe-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchSubscription(
  ctx: ToolContext<StripeClient>,
  subscriptionId: string,
): Promise<SubscriptionResponse> {
  return ctx.provider.get<SubscriptionResponse>(`/v1/subscriptions/${subscriptionId}`);
}

async function fetchCustomer(
  ctx: ToolContext<StripeClient>,
  customerId: string,
): Promise<CustomerIdentity> {
  return ctx.provider.get<CustomerIdentity>(`/v1/customers/${customerId}`);
}

// ─── Compute / Derive helpers ────────────────────────────────────

function safeTimestamp(unix: number | null | undefined): string {
  if (unix == null || isNaN(unix)) return "N/A";
  return new Date(unix * 1000).toISOString();
}

function computeVerificationResult(
  preState: SubscriptionResponse,
  postState: SubscriptionResponse,
): VerificationResult {
  const isPaused = postState.pause_collection != null;
  const verificationStatus: "PAUSED" | "NOT_PAUSED" = isPaused ? "PAUSED" : "NOT_PAUSED";
  const pauseBehavior = isPaused ? (postState.pause_collection?.behavior ?? null) : null;
  const resumesAt =
    isPaused && postState.pause_collection?.resumes_at != null
      ? postState.pause_collection.resumes_at
      : null;
  const isIndefinite = isPaused && resumesAt === null;
  const statusChanged = preState.status !== postState.status;
  const currentPeriodEndDate = safeTimestamp(postState.current_period_end);
  const resumesAtDate = resumesAt != null ? safeTimestamp(resumesAt) : null;
  return { isPaused, verificationStatus, pauseBehavior, resumesAt, isIndefinite, statusChanged, currentPeriodEndDate, resumesAtDate };
}

function enrichSubscriptionItems(preState: SubscriptionResponse): SubscriptionItemEnriched[] {
  return preState.items.data.map((item) => ({
    itemId: item.id,
    priceId: item.price.id,
    priceNickname: item.price.nickname ?? "(no nickname)",
    unitAmount: item.price.unit_amount,
    currency: item.price.currency,
  }));
}

// ─── Content builder ─────────────────────────────────────────────

function buildContent(
  subscriptionId: string,
  customer: CustomerIdentity,
  verification: VerificationResult,
  preState: SubscriptionResponse,
  items: SubscriptionItemEnriched[],
  maxResults: number,
): { text: string; total: number; shownCount: number } {
  const contextLine = `Pause verification for subscription ${subscriptionId} — customer ${customer.email} (${customer.id})`;
  const kvCustomer = [
    `ID: ${customer.id}`,
    `Name: ${customer.name ?? "(no name)"}`,
    `Email: ${customer.email}`,
    `Currency: ${customer.currency}`,
    `Balance: ${String(customer.balance)}`,
  ].join("\n");
  const kvVerification = [
    `Verification Status: ${verification.verificationStatus}`,
    `Is Paused: ${String(verification.isPaused)}`,
    `Pause Behavior: ${verification.pauseBehavior ?? "N/A"}`,
    `Is Indefinite: ${String(verification.isIndefinite)}`,
    `Status Changed: ${String(verification.statusChanged)}`,
    `Resumes At: ${verification.resumesAtDate ?? "N/A"}`,
    `Current Period End: ${verification.currentPeriodEndDate}`,
  ].join("\n");
  const kvState = [
    `ID: ${preState.id}`,
    `Pre-Pause Status: ${preState.status}`,
    `Period Start: ${safeTimestamp(preState.current_period_start)}`,
    `Period End: ${safeTimestamp(preState.current_period_end)}`,
    `Cancel At Period End: ${String(preState.cancel_at_period_end)}`,
  ].join("\n");
  const total = items.length;
  const shown = items.slice(0, maxResults);
  const headers = ["Item ID", "Price ID", "Price Nickname", "Unit Amount", "Currency"];
  const rows: Record<string, string>[] = shown.map((item) => ({
    "Item ID": item.itemId,
    "Price ID": item.priceId,
    "Price Nickname": item.priceNickname,
    "Unit Amount": String(item.unitAmount),
    "Currency": item.currency,
  }));
  const text = [
    contextLine, "",
    "## Customer Identity", kvCustomer, "",
    "## Pause Verification Result", kvVerification, "",
    "## Subscription State", kvState, "",
    "## Subscription Items", formatCSV(headers, rows),
  ].join("\n");
  return { text, total, shownCount: shown.length };
}

// ─── Handler ─────────────────────────────────────────────────────

export const subscriptionPauseVerifierHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown>;
  validateRequiredString(p, "subscription_id");
  const params = rawParams as unknown as SubscriptionPauseVerifierParams;

  // Step 1: Fetch data (sequential — c2 depends on c1, c3 depends on c2)
  const preState = await fetchSubscription(ctx, params.subscription_id);
  if (!preState) throw noDataError("Subscription", params.subscription_id);
  const customerIdentity = await fetchCustomer(ctx, preState.customer);
  const postState = await fetchSubscription(ctx, params.subscription_id);

  // Step 2: Transform
  const verificationResult = computeVerificationResult(preState, postState);
  const subscriptionItems = enrichSubscriptionItems(preState);

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const { text, total, shownCount } = buildContent(
    params.subscription_id, customerIdentity, verificationResult, preState, subscriptionItems, maxResults,
  );
  const { content: trimmed, pagination } = enforceTokenBudget(text, budget, total, shownCount, 0);

  // Step 4: Hints
  const hints: string[] = [
    "Stripe pause_collection.behavior values: 'void' (voids invoices during pause), 'keep_as_draft' (keeps invoices as draft), 'mark_uncollectible' (marks invoices as uncollectible).",
    "pause_collection.resumes_at is a Unix timestamp in seconds; null means indefinite pause — requires manual resume via PATCH with pause_collection=null.",
    "Subscription status values during pause lifecycle: active (before pause), paused (after pause_collection set), active (after resume).",
    "To apply a pause, a human operator must PATCH /v1/subscriptions/{id} with pause_collection[behavior]=void|keep_as_draft|mark_uncollectible.",
  ];
  if (verificationResult.verificationStatus === "NOT_PAUSED") {
    hints.push("Subscription is NOT paused — pause_collection is null. Confirm the PATCH has been applied by the agent before calling this tool for post-pause verification.");
  }
  if (verificationResult.isPaused && verificationResult.isIndefinite) {
    hints.push("Pause is INDEFINITE — no resume date set. Confirm with the customer whether they expect automatic resumption or if a specific date should be set.");
  }
  if (verificationResult.isPaused && verificationResult.resumesAt !== null) {
    hints.push(`Pause will auto-resume at ${verificationResult.resumesAtDate}. Confirm this date with the customer before ending the call.`);
  }
  if (preState.status === "past_due" || preState.status === "unpaid") {
    hints.push(`Subscription was in '${preState.status}' state before pause — outstanding invoices may remain due and are not automatically voided by the pause.`);
  }
  if (preState.cancel_at_period_end === true) {
    hints.push("Subscription has cancel_at_period_end=true. Pausing a subscription scheduled for cancellation may interact with the cancellation — verify expected behavior with the customer.");
  }

  return { content: trimmed, hints, pagination };
};

void SubscriptionPauseVerifierInput;
