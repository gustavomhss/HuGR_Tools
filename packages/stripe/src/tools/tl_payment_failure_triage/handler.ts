import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { PaymentFailureTriageInput } from "./schema.js";
import type {
  PaymentFailureTriageParams,
  ChargeItem,
  PaymentIntentItem,
  PaymentIntentDetail,
  PaymentMethodResponse,
  StripeListResponse,
  RepresentativePIDetail,
  PaymentMethodDetail,
  FailureCodeFrequency,
  StuckPIByStatus,
  SummaryStats,
} from "./types.js";
import { formatCSV } from "../../adapter/stripe-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/stripe-output.js";
import { noDataError } from "../../adapter/stripe-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

const STUCK_STATUSES = new Set([
  "requires_action",
  "requires_payment_method",
  "requires_confirmation",
  "requires_capture",
]);

async function fetchCharges(
  ctx: ToolContext<StripeClient>,
  params: PaymentFailureTriageParams,
): Promise<StripeListResponse<ChargeItem>> {
  const qp: Record<string, string> = {
    "created[gte]": String(params.created_gte),
    "limit": String(params.limit ?? 100),
  };
  if (params.created_lte != null) qp["created[lte]"] = String(params.created_lte);
  if (params.currency != null) qp["currency"] = params.currency;
  return ctx.provider.get<StripeListResponse<ChargeItem>>("/v1/charges", qp);
}

async function fetchPaymentIntents(
  ctx: ToolContext<StripeClient>,
  params: PaymentFailureTriageParams,
): Promise<StripeListResponse<PaymentIntentItem>> {
  const qp: Record<string, string> = {
    "created[gte]": String(params.created_gte),
    "limit": String(params.limit ?? 100),
  };
  if (params.created_lte != null) qp["created[lte]"] = String(params.created_lte);
  if (params.currency != null) qp["currency"] = params.currency;
  return ctx.provider.get<StripeListResponse<PaymentIntentItem>>("/v1/payment_intents", qp);
}

async function fetchPaymentIntentDetail(
  ctx: ToolContext<StripeClient>,
  intentId: string,
): Promise<PaymentIntentDetail> {
  return ctx.provider.get<PaymentIntentDetail>(`/v1/payment_intents/${intentId}`, {});
}

async function fetchPaymentMethod(
  ctx: ToolContext<StripeClient>,
  paymentMethodId: string,
): Promise<PaymentMethodResponse> {
  return ctx.provider.get<PaymentMethodResponse>(`/v1/payment_methods/${paymentMethodId}`, {});
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeFailureCodeFrequency(failedCharges: ChargeItem[]): FailureCodeFrequency[] {
  const counts = new Map<string, number>();
  for (const charge of failedCharges) {
    const code = charge.failure_code ?? "unknown";
    counts.set(code, (counts.get(code) ?? 0) + 1);
  }
  const total = failedCharges.length;
  return Array.from(counts.entries())
    .map(([failure_code, count]) => ({
      failure_code,
      count,
      percentage: total > 0 ? ((count / total) * 100).toFixed(1) + "%" : "0.0%",
    }))
    .sort((a, b) => b.count - a.count);
}

function computeStuckPIByStatus(stuckPIs: PaymentIntentItem[]): StuckPIByStatus[] {
  const counts = new Map<string, number>();
  for (const pi of stuckPIs) {
    counts.set(pi.status, (counts.get(pi.status) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([status, count]) => ({ status, count }))
    .sort((a, b) => b.count - a.count);
}

function extractRepresentativePIDetail(detail: PaymentIntentDetail): RepresentativePIDetail {
  return {
    id: detail.id,
    status: detail.status,
    amount: detail.amount,
    currency: detail.currency,
    payment_method: detail.payment_method,
    last_payment_error_code: detail.last_payment_error?.code ?? null,
    last_payment_error_message: detail.last_payment_error?.message ?? null,
    last_payment_error_decline_code: detail.last_payment_error?.decline_code ?? null,
    next_action_type: detail.next_action?.type ?? null,
  };
}

function extractPaymentMethodDetail(pm: PaymentMethodResponse): PaymentMethodDetail {
  return {
    id: pm.id,
    type: pm.type,
    card_brand: pm.card?.brand ?? null,
    card_last4: pm.card?.last4 ?? null,
    card_funding: pm.card?.funding ?? null,
    card_country: pm.card?.country ?? null,
    card_exp_month: pm.card?.exp_month ?? null,
    card_exp_year: pm.card?.exp_year ?? null,
    livemode: pm.livemode,
  };
}

function computeSummaryStats(
  allCharges: ChargeItem[],
  failedCharges: ChargeItem[],
  allPIs: PaymentIntentItem[],
  stuckPIs: PaymentIntentItem[],
  failureCodeFrequency: FailureCodeFrequency[],
  chargesHasMore: boolean,
  pisHasMore: boolean,
): SummaryStats {
  const total = allCharges.length;
  const failedCount = failedCharges.length;
  return {
    total_charges: total,
    failed_charge_count: failedCount,
    failed_charge_rate_pct: total > 0 ? ((failedCount / total) * 100).toFixed(1) : "0.0",
    total_pis: allPIs.length,
    stuck_pi_count: stuckPIs.length,
    top_failure_code: failureCodeFrequency.length > 0 ? failureCodeFrequency[0]!.failure_code : "none",
    top_failure_code_count: failureCodeFrequency.length > 0 ? failureCodeFrequency[0]!.count : 0,
    charges_has_more: chargesHasMore,
    pis_has_more: pisHasMore,
  };
}

// ─── Output builders ─────────────────────────────────────────────

function buildSummarySection(stats: SummaryStats): string {
  const lines = [
    `Total Charges: ${stats.total_charges}`,
    `Failed Charges: ${stats.failed_charge_count}`,
    `Failure Rate: ${stats.failed_charge_rate_pct}%`,
    `Total PaymentIntents: ${stats.total_pis}`,
    `Stuck PaymentIntents: ${stats.stuck_pi_count}`,
    `Top Failure Code: ${stats.top_failure_code}`,
    `Top Failure Code Count: ${stats.top_failure_code_count}`,
    `Charges Has More: ${stats.charges_has_more}`,
    `PIs Has More: ${stats.pis_has_more}`,
  ];
  return `## Triage Summary\n${lines.join("\n")}`;
}

function buildFailureCodeSection(items: FailureCodeFrequency[]): string {
  if (items.length === 0) return "## Failure Code Frequency\nNo failures recorded.";
  const headers = ["Failure Code", "Count", "Percentage"];
  const rows: Record<string, string>[] = items.map((item) => ({
    "Failure Code": item.failure_code,
    "Count": String(item.count),
    "Percentage": item.percentage,
  }));
  return `## Failure Code Frequency\n${formatCSV(headers, rows)}`;
}

function buildStuckPISection(items: StuckPIByStatus[]): string {
  if (items.length === 0) return "## Stuck PaymentIntents by Status\nNo stuck PaymentIntents.";
  const headers = ["Status", "Count"];
  const rows: Record<string, string>[] = items.map((item) => ({
    "Status": item.status,
    "Count": String(item.count),
  }));
  return `## Stuck PaymentIntents by Status\n${formatCSV(headers, rows)}`;
}

function buildRepresentativePISection(detail: RepresentativePIDetail | null): string {
  if (detail === null) return "## Representative Stuck PaymentIntent Detail\nNot available.";
  const lines = [
    `ID: ${detail.id}`,
    `Status: ${detail.status}`,
    `Amount: ${detail.amount}`,
    `Currency: ${detail.currency}`,
    `Payment Method: ${detail.payment_method ?? "none"}`,
    `Error Code: ${detail.last_payment_error_code ?? "none"}`,
    `Error Message: ${detail.last_payment_error_message ?? "none"}`,
    `Decline Code: ${detail.last_payment_error_decline_code ?? "none"}`,
    `Next Action: ${detail.next_action_type ?? "none"}`,
  ];
  return `## Representative Stuck PaymentIntent Detail\n${lines.join("\n")}`;
}

function buildPaymentMethodSection(detail: PaymentMethodDetail | null): string {
  if (detail === null) return "## Payment Method Profile\nNot available.";
  const expiry =
    detail.card_exp_month != null
      ? `${detail.card_exp_month}/${detail.card_exp_year}`
      : "N/A";
  const lines = [
    `ID: ${detail.id}`,
    `Type: ${detail.type}`,
    `Card Brand: ${detail.card_brand ?? "N/A"}`,
    `Card Last4: ${detail.card_last4 ?? "N/A"}`,
    `Card Funding: ${detail.card_funding ?? "N/A"}`,
    `Card Country: ${detail.card_country ?? "N/A"}`,
    `Expiry: ${expiry}`,
    `Live Mode: ${detail.livemode}`,
  ];
  return `## Payment Method Profile\n${lines.join("\n")}`;
}

function buildHints(
  stats: SummaryStats,
  failureCodeFrequency: FailureCodeFrequency[],
  stuckPIByStatus: StuckPIByStatus[],
  paymentMethodDetail: PaymentMethodDetail | null,
): string[] {
  const hints: string[] = [
    "Charge failure_code common values: card_declined, insufficient_funds, expired_card, incorrect_cvc, do_not_honor, lost_card, stolen_card, processing_error, fraudulent.",
    "PaymentIntent stuck statuses: requires_action (awaiting 3DS/redirect), requires_payment_method (card declined — needs new card), requires_confirmation (not yet confirmed), requires_capture (authorized but not captured).",
    "Amounts are in the smallest currency unit (cents for USD). Divide by 100 for display.",
    "Stripe list endpoints return max 100 records per call. If has_more=true, increase the time window precision or add more filters to avoid truncation.",
  ];

  if (parseFloat(stats.failed_charge_rate_pct) > 20) {
    hints.push(
      `${stats.failed_charge_count} of ${stats.total_charges} charges failed (${stats.failed_charge_rate_pct}%) — above 20% threshold, likely a systemic issue rather than isolated user error.`,
    );
  }
  if (stats.stuck_pi_count > 0 && stuckPIByStatus.length > 0) {
    hints.push(
      `${stats.stuck_pi_count} PaymentIntents are stuck (not yet failed). Top stuck status: '${stuckPIByStatus[0]!.status}'. These may resolve with customer action or retry — they are NOT counted in failed_charge_count.`,
    );
  }
  if (
    failureCodeFrequency.length > 0 &&
    failureCodeFrequency[0]!.failure_code === "card_declined" &&
    parseFloat(failureCodeFrequency[0]!.percentage) > 50
  ) {
    hints.push(
      "Over 50% of failures are generic card_declined with no sub-code. Use tl_payment_3ds_diagnosis to check if 3DS authentication is the underlying root cause.",
    );
  }
  if (paymentMethodDetail !== null && paymentMethodDetail.livemode === false) {
    hints.push(
      "Representative PaymentMethod is in test mode (livemode=false). Confirm the API key in use is the live key if this is a production incident.",
    );
  }
  if (stats.charges_has_more || stats.pis_has_more) {
    hints.push(
      "Result set was truncated (has_more=true). Narrow the created_gte/created_lte window or reduce scope to avoid missing failures outside the returned page.",
    );
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const paymentFailureTriageHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as PaymentFailureTriageParams;

  // Step 1: Fetch c1 and c2 in parallel (both CRITICAL)
  const [chargesResult, pisResult] = await Promise.allSettled([
    fetchCharges(ctx, params),
    fetchPaymentIntents(ctx, params),
  ]);

  if (chargesResult.status === "rejected") throw chargesResult.reason as Error;
  if (pisResult.status === "rejected") throw pisResult.reason as Error;

  const allCharges = chargesResult.value.data;
  const chargesHasMore = chargesResult.value.has_more;
  const allPIs = pisResult.value.data;
  const pisHasMore = pisResult.value.has_more;

  if (allCharges.length === 0) {
    throw noDataError("Charge", "incident window");
  }

  // Step 2: Transform (t1–t4, t7)
  const failedCharges = allCharges.filter((c) => c.status === "failed");
  const failureCodeFrequency = computeFailureCodeFrequency(failedCharges);
  const stuckPIs = allPIs.filter((pi) => STUCK_STATUSES.has(pi.status));
  const stuckPIByStatus = computeStuckPIByStatus(stuckPIs);
  const summaryStats = computeSummaryStats(
    allCharges, failedCharges, allPIs, stuckPIs,
    failureCodeFrequency, chargesHasMore, pisHasMore,
  );

  // Step 3: Fetch c3 ENRICHMENT — representative stuck PI detail
  let representativePIDetail: RepresentativePIDetail | null = null;
  if (stuckPIs.length > 0) {
    try {
      const piDetail = await fetchPaymentIntentDetail(ctx, stuckPIs[0]!.id);
      representativePIDetail = extractRepresentativePIDetail(piDetail);
    } catch {
      representativePIDetail = null;
    }
  }

  // Step 4: Fetch c4 ENRICHMENT — payment method detail
  let paymentMethodDetail: PaymentMethodDetail | null = null;
  if (representativePIDetail?.payment_method != null) {
    try {
      const pmDetail = await fetchPaymentMethod(ctx, representativePIDetail.payment_method);
      paymentMethodDetail = extractPaymentMethodDetail(pmDetail);
    } catch {
      paymentMethodDetail = null;
    }
  }

  // Step 5: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const shownFailureCodes = failureCodeFrequency.slice(0, maxResults);
  const shownStuckPIs = stuckPIByStatus.slice(0, maxResults);
  const totalItems = failureCodeFrequency.length + stuckPIByStatus.length;
  const shownItems = shownFailureCodes.length + shownStuckPIs.length;

  const contextLine = [
    `Showing ${summaryStats.total_charges} charges and ${summaryStats.total_pis} payment intents`,
    `from the incident window. ${summaryStats.failed_charge_count} failed charges`,
    `(${summaryStats.failed_charge_rate_pct}%), ${summaryStats.stuck_pi_count} stuck PaymentIntents.`,
  ].join(" ");

  const content = [
    contextLine,
    buildSummarySection(summaryStats),
    buildFailureCodeSection(shownFailureCodes),
    buildStuckPISection(shownStuckPIs),
    buildRepresentativePISection(representativePIDetail),
    buildPaymentMethodSection(paymentMethodDetail),
  ].join("\n\n");

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, totalItems, shownItems, 0,
  );

  // Step 6: Hints
  const hints = buildHints(summaryStats, failureCodeFrequency, stuckPIByStatus, paymentMethodDetail);

  return { content: trimmed, hints, pagination };
};

void PaymentFailureTriageInput;
