import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { CancellationSpikeAnalysisInput } from "./schema.js";
import type {
  CancellationSpikeAnalysisParams,
  SubscriptionItem,
  CustomerItem,
  EnrichedCancellation,
  ReasonBreakdownRow,
  MrrSummary,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/stripe-output.js";

// ─── Response envelopes ───────────────────────────────────────────

interface SubscriptionListResponse {
  data: SubscriptionItem[];
  has_more: boolean;
}

interface CustomerListResponse {
  data: CustomerItem[];
  has_more: boolean;
}

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchSubscriptions(
  ctx: ToolContext<StripeClient>,
  params: CancellationSpikeAnalysisParams,
): Promise<SubscriptionListResponse> {
  const qp: Record<string, string> = {
    status: "canceled",
    "created[gte]": String(params.window_start),
    "created[lte]": String(params.window_end),
    limit: String(params.limit ?? 100),
  };
  if (params.plan_id) qp["price"] = params.plan_id;
  return ctx.provider.get<SubscriptionListResponse>("/v1/subscriptions", qp);
}

async function fetchCustomers(ctx: ToolContext<StripeClient>): Promise<CustomerListResponse> {
  return ctx.provider.get<CustomerListResponse>("/v1/customers", { limit: "100" });
}

// ─── Compute / Derive helpers ────────────────────────────────────

const VOLUNTARY_REASONS = new Set([
  "customer_service", "low_quality", "missing_features", "other",
  "switched_service", "too_expensive", "unused",
]);

function computeChurnType(reason: string | null | undefined): "VOLUNTARY" | "INVOLUNTARY" | "UNKNOWN" {
  if (reason === "payment_failure") return "INVOLUNTARY";
  if (reason != null && VOLUNTARY_REASONS.has(reason)) return "VOLUNTARY";
  return "UNKNOWN";
}

function classifySubscriptions(subs: SubscriptionItem[]): EnrichedCancellation[] {
  return subs.map((sub) => {
    const price = sub.items.data[0]?.price;
    const reason = sub.cancellation_details?.reason ?? null;
    return {
      id: sub.id,
      customer: sub.customer,
      cancellation_details: sub.cancellation_details,
      cancel_at_period_end: sub.cancel_at_period_end,
      ended_at: sub.ended_at,
      created: sub.created,
      price_id: price?.id ?? "",
      unit_amount: price?.unit_amount ?? 0,
      currency: price?.currency ?? "usd",
      nickname: price?.nickname ?? null,
      interval: price?.recurring?.interval ?? "month",
      churn_type: computeChurnType(reason),
      customer_email: null,
      customer_name: null,
      customer_created: null,
    };
  });
}

function buildReasonBreakdown(classified: EnrichedCancellation[]): ReasonBreakdownRow[] {
  const groups = new Map<string, ReasonBreakdownRow>();
  for (const sub of classified) {
    const key = sub.cancellation_details?.reason ?? "unknown";
    const existing = groups.get(key);
    if (existing) {
      existing.count++;
      existing.mrr_impact_cents += sub.unit_amount;
    } else {
      groups.set(key, { reason_code: key, churn_type: sub.churn_type, count: 1, mrr_impact_cents: sub.unit_amount });
    }
  }
  return [...groups.values()].sort((a, b) => b.count - a.count);
}

function computeMrrSummary(classified: EnrichedCancellation[], hasMore: boolean): MrrSummary {
  const voluntary = classified.filter((s) => s.churn_type === "VOLUNTARY");
  const involuntary = classified.filter((s) => s.churn_type === "INVOLUNTARY");
  const unknown = classified.filter((s) => s.churn_type === "UNKNOWN");
  return {
    total_cancellations: classified.length,
    voluntary_count: voluntary.length,
    involuntary_count: involuntary.length,
    unknown_count: unknown.length,
    total_mrr_impact_cents: classified.reduce((s, c) => s + c.unit_amount, 0),
    voluntary_mrr_cents: voluntary.reduce((s, c) => s + c.unit_amount, 0),
    involuntary_mrr_cents: involuntary.reduce((s, c) => s + c.unit_amount, 0),
    currency: classified[0]?.currency ?? "usd",
    has_more: hasMore,
  };
}

function enrichWithCustomers(
  classified: EnrichedCancellation[],
  customerMap: Map<string, CustomerItem>,
): EnrichedCancellation[] {
  const enriched = classified.map((sub) => {
    const cust = customerMap.get(sub.customer);
    return { ...sub, customer_email: cust?.email ?? null, customer_name: cust?.name ?? null, customer_created: cust?.created ?? null };
  });
  return enriched.sort((a, b) => (b.ended_at ?? 0) - (a.ended_at ?? 0));
}

function formatCents(amount: number, currency: string): string {
  return `$${(amount / 100).toFixed(2)} ${currency.toUpperCase()}`;
}

function formatTs(ts: number | null): string {
  if (ts === null) return "—";
  return new Date(ts * 1000).toISOString().split("T")[0] ?? "—";
}

function buildSummarySection(s: MrrSummary): string {
  return [
    `Total Cancellations: ${s.total_cancellations}`,
    `Voluntary: ${s.voluntary_count}`,
    `Involuntary: ${s.involuntary_count}`,
    `Unknown: ${s.unknown_count}`,
    `Total MRR Impact: ${formatCents(s.total_mrr_impact_cents, s.currency)}`,
    `Voluntary MRR Impact: ${formatCents(s.voluntary_mrr_cents, s.currency)}`,
    `Involuntary MRR Impact: ${formatCents(s.involuntary_mrr_cents, s.currency)}`,
  ].join("\n");
}

function buildHints(summary: MrrSummary, limit: number, degraded: string[]): string[] {
  const hints: string[] = [
    "Voluntary reason codes: customer_service, low_quality, missing_features, other, switched_service, too_expensive, unused. Involuntary reason code: payment_failure.",
    "MRR values are in the smallest currency unit (e.g., cents for USD). Divide by 100 for display. Annual plans are NOT normalized to monthly MRR — unit_amount reflects the full billing period.",
    "cancel_at_period_end=true subscriptions are included if their created timestamp falls within the analysis window.",
    "Stripe returns a maximum of 100 subscriptions per page. If has_more=true, only the first page is analyzed.",
  ];
  if (summary.has_more) {
    hints.push(`More than ${limit} cancellations exist in this window — analysis covers only the first ${summary.total_cancellations}. Narrow the time window or reduce limit to capture all cancellations.`);
  }
  if (summary.involuntary_count > summary.voluntary_count) {
    hints.push(`Involuntary cancellations (${summary.involuntary_count}) exceed voluntary (${summary.voluntary_count}). Investigate recent payment failure rates and dunning configuration.`);
  }
  if (summary.unknown_count > 0) {
    hints.push(`${summary.unknown_count} cancellations have no reason code recorded. These may be API-triggered cancellations or cancellations from before reason capture was enabled.`);
  }
  if (summary.total_cancellations === 0) {
    hints.push("No canceled subscriptions found in the specified window. Verify window_start and window_end are Unix timestamps in seconds (not milliseconds).");
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const cancellationSpikeAnalysisHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as CancellationSpikeAnalysisParams;

  // Step 1: Fetch
  const [r1, r2] = await Promise.allSettled([
    fetchSubscriptions(ctx, params),
    fetchCustomers(ctx),
  ]);

  if (r1.status === "rejected") throw r1.reason;
  const { data: subs, has_more: hasMore } = r1.value;
  const customers = r2.status === "fulfilled" ? r2.value.data : [];
  const degraded: string[] = [];
  if (r2.status === "rejected") degraded.push("Customer");

  // Step 2: Transform
  const classified = classifySubscriptions(subs);
  const reasonBreakdown = buildReasonBreakdown(classified);
  const mrrSummary = computeMrrSummary(classified, hasMore);
  const customerMap = new Map(customers.map((c) => [c.id, c]));
  const enriched = enrichWithCustomers(classified, customerMap);

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = enriched.length;
  const shown = enriched.slice(0, maxResults);

  const reasonHeaders = ["Reason Code", "Churn Type", "Count", "MRR Impact"];
  const reasonRows: Record<string, string>[] = reasonBreakdown.map((r) => ({
    "Reason Code": r.reason_code,
    "Churn Type": r.churn_type,
    "Count": String(r.count),
    "MRR Impact": formatCents(r.mrr_impact_cents, mrrSummary.currency),
  }));

  const subHeaders = ["Subscription ID", "Customer", "Email", "Reason", "Churn Type", "Plan", "MRR", "Canceled At"];
  const subRows: Record<string, string>[] = shown.map((s) => ({
    "Subscription ID": s.id,
    "Customer": s.customer_name ?? s.customer,
    "Email": s.customer_email ?? "—",
    "Reason": s.cancellation_details?.reason ?? "unknown",
    "Churn Type": s.churn_type,
    "Plan": s.nickname ?? s.price_id,
    "MRR": formatCents(s.unit_amount, s.currency),
    "Canceled At": formatTs(s.ended_at),
  }));

  const contextLine = `Showing ${mrrSummary.total_cancellations} cancellations — ${mrrSummary.voluntary_count} voluntary, ${mrrSummary.involuntary_count} involuntary, ${mrrSummary.unknown_count} unknown`;
  const content = [
    contextLine,
    "",
    "## Cancellation Spike Summary",
    buildSummarySection(mrrSummary),
    "",
    "## Cancellation Reason Breakdown",
    formatCSV(reasonHeaders, reasonRows),
    "",
    "## Canceled Subscriptions",
    formatCSV(subHeaders, subRows),
  ].join("\n");

  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shown.length, 0);

  // Step 4: Hints
  const hints = buildHints(mrrSummary, params.limit ?? 100, degraded);

  return { content: trimmed, hints, pagination };
};

void CancellationSpikeAnalysisInput;
