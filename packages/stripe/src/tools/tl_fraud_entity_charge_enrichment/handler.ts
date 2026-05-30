import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { FraudEntityChargeEnrichmentInput } from "./schema.js";
import type { FraudEntityChargeEnrichmentParams } from "./types.js";
import type { DisputeItem, EFWItem, ReviewItem, ChargeDetail, EnrichedDispute, SummaryData, ValueListEntry } from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/stripe-output.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchDisputes(
  ctx: ToolContext<StripeClient>,
  params: FraudEntityChargeEnrichmentParams,
  limit: number,
): Promise<{ data: DisputeItem[]; has_more: boolean }> {
  const q: Record<string, string> = { limit: String(limit) };
  if (params.charge_id) {
    q["charge"] = params.charge_id;
  } else {
    q["created[gte]"] = String(params.created_after);
    if (params.created_before != null) q["created[lte]"] = String(params.created_before);
  }
  return ctx.provider.get<{ data: DisputeItem[]; has_more: boolean }>("/v1/disputes", q);
}

async function fetchEarlyFraudWarnings(
  ctx: ToolContext<StripeClient>,
  params: FraudEntityChargeEnrichmentParams,
  limit: number,
): Promise<{ data: EFWItem[]; has_more: boolean }> {
  const q: Record<string, string> = { limit: String(limit) };
  if (params.charge_id) {
    q["charge"] = params.charge_id;
  } else {
    q["created[gte]"] = String(params.created_after);
    if (params.created_before != null) q["created[lte]"] = String(params.created_before);
  }
  return ctx.provider.get<{ data: EFWItem[]; has_more: boolean }>("/v1/radar/early_fraud_warnings", q);
}

async function fetchReviews(
  ctx: ToolContext<StripeClient>,
  params: FraudEntityChargeEnrichmentParams,
  limit: number,
): Promise<{ data: ReviewItem[]; has_more: boolean }> {
  const q: Record<string, string> = { limit: String(limit) };
  if (!params.charge_id) {
    q["created[gte]"] = String(params.created_after);
    if (params.created_before != null) q["created[lte]"] = String(params.created_before);
  }
  return ctx.provider.get<{ data: ReviewItem[]; has_more: boolean }>("/v1/reviews", q);
}

async function fetchCharge(ctx: ToolContext<StripeClient>, chargeId: string): Promise<ChargeDetail> {
  return ctx.provider.get<ChargeDetail>(`/v1/charges/${chargeId}`, {});
}

// ─── Build helpers ───────────────────────────────────────────────

async function buildChargeMap(
  ctx: ToolContext<StripeClient>,
  disputes: DisputeItem[],
): Promise<Map<string, ChargeDetail>> {
  const uniqueIds = [...new Set(disputes.map((d) => d.charge))];
  if (uniqueIds.length === 0) return new Map();
  const settled = await Promise.allSettled(uniqueIds.map((id) => fetchCharge(ctx, id)));
  const map = new Map<string, ChargeDetail>();
  settled.forEach((result, i) => {
    if (result.status === "fulfilled") map.set(uniqueIds[i]!, result.value);
  });
  return map;
}

function buildEfwByChargeId(efwList: EFWItem[]): Map<string, EFWItem[]> {
  const map = new Map<string, EFWItem[]>();
  for (const efw of efwList) {
    if (!efw.charge) continue;
    const arr = map.get(efw.charge) ?? [];
    arr.push(efw);
    map.set(efw.charge, arr);
  }
  return map;
}

function buildReviewByChargeId(reviewList: ReviewItem[]): Map<string, ReviewItem[]> {
  const map = new Map<string, ReviewItem[]>();
  for (const review of reviewList) {
    if (!review.charge) continue;
    const arr = map.get(review.charge) ?? [];
    arr.push(review);
    map.set(review.charge, arr);
  }
  return map;
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeSummary(
  sortedDisputes: EnrichedDispute[],
  earlyFraudWarnings: EFWItem[],
  reviews: ReviewItem[],
): SummaryData {
  const disputesByStatus: Record<string, number> = {};
  const disputesByReason: Record<string, number> = {};
  let totalExposure = 0;
  for (const d of sortedDisputes) {
    disputesByStatus[d.status] = (disputesByStatus[d.status] ?? 0) + 1;
    disputesByReason[d.reason] = (disputesByReason[d.reason] ?? 0) + 1;
    totalExposure += d.amount;
  }
  return {
    totalDisputes: sortedDisputes.length,
    disputesByStatus,
    disputesByReason,
    totalEfwCount: earlyFraudWarnings.length,
    actionableEfwCount: earlyFraudWarnings.filter((e) => e.actionable === true).length,
    openReviewCount: reviews.filter((r) => r.open === true).length,
    totalExposureMinorUnits: totalExposure,
    currency: sortedDisputes[0]?.currency ?? "usd",
    disputesWithEfw: sortedDisputes.filter((d) => d.hasEfw).length,
    disputesInReview: sortedDisputes.filter((d) => d.inReview).length,
  };
}

function computeValueListVerification(
  earlyFraudWarnings: EFWItem[],
  includeValueListCheck: boolean,
): ValueListEntry[] | null {
  if (!includeValueListCheck || earlyFraudWarnings.length === 0) return null;
  const map = new Map<string, { count: number; actionable_count: number }>();
  for (const efw of earlyFraudWarnings) {
    const entry = map.get(efw.fraud_type) ?? { count: 0, actionable_count: 0 };
    entry.count += 1;
    if (efw.actionable) entry.actionable_count += 1;
    map.set(efw.fraud_type, entry);
  }
  return [...map.entries()]
    .map(([fraud_type, { count, actionable_count }]) => ({ fraud_type, count, actionable_count }))
    .sort((a, b) => b.count - a.count);
}

// ─── Format helpers ───────────────────────────────────────────────

function formatSummarySection(summary: SummaryData): string {
  const exposure = (summary.totalExposureMinorUnits / 100).toFixed(2);
  const statusStr =
    Object.entries(summary.disputesByStatus)
      .map(([k, v]) => `${k}: ${v}`)
      .join(", ") || "—";
  const reasonStr =
    Object.entries(summary.disputesByReason)
      .map(([k, v]) => `${k}: ${v}`)
      .join(", ") || "—";
  return [
    "## Fraud Signal Summary",
    `Total Disputes: ${summary.totalDisputes}`,
    `Total Exposure: ${exposure} ${summary.currency.toUpperCase()}`,
    `Disputes by Status: ${statusStr}`,
    `Disputes by Reason: ${reasonStr}`,
    `Total EFW Count: ${summary.totalEfwCount}`,
    `Actionable EFW: ${summary.actionableEfwCount}`,
    `Open Reviews: ${summary.openReviewCount}`,
    `Disputes with EFW: ${summary.disputesWithEfw}`,
    `Disputes in Review: ${summary.disputesInReview}`,
  ].join("\n");
}

function formatDisputesTable(disputes: EnrichedDispute[]): string {
  const headers = ["Dispute ID", "Charge ID", "Amount", "Currency", "Status", "Reason", "EFW", "In Review", "Evidence Due", "Card Brand / Last4"];
  if (disputes.length === 0) {
    return "## Disputes with Charge Enrichment\nNo disputes found in the specified window.";
  }
  const rows: Record<string, string>[] = disputes.map((d) => ({
    "Dispute ID": d.id,
    "Charge ID": d.charge,
    "Amount": (d.amount / 100).toFixed(2),
    "Currency": d.currency.toUpperCase(),
    "Status": d.status,
    "Reason": d.reason,
    "EFW": d.hasEfw ? "yes" : "no",
    "In Review": d.inReview ? "yes" : "no",
    "Evidence Due": d.evidence_details?.due_by ? String(d.evidence_details.due_by) : "—",
    "Card Brand / Last4": d.chargeDetail?.payment_method_details?.card
      ? `${d.chargeDetail.payment_method_details.card.brand} / ${d.chargeDetail.payment_method_details.card.last4}`
      : "—",
  }));
  return `## Disputes with Charge Enrichment\n${formatCSV(headers, rows)}`;
}

function formatEFWTable(efwList: EFWItem[]): string {
  const headers = ["EFW ID", "Charge ID", "Fraud Type", "Actionable", "Created"];
  if (efwList.length === 0) {
    return "## Early Fraud Warnings\nNo early fraud warnings in the specified window.";
  }
  const rows: Record<string, string>[] = efwList.map((e) => ({
    "EFW ID": e.id,
    "Charge ID": e.charge,
    "Fraud Type": e.fraud_type,
    "Actionable": e.actionable ? "yes" : "no",
    "Created": String(e.created),
  }));
  return `## Early Fraud Warnings\n${formatCSV(headers, rows)}`;
}

function formatOpenReviewsTable(openReviews: ReviewItem[]): string {
  const headers = ["Review ID", "Charge ID", "Payment Intent", "Open", "Opened Reason"];
  if (openReviews.length === 0) {
    return "## Open Reviews\nNo open reviews in the specified window.";
  }
  const rows: Record<string, string>[] = openReviews.map((r) => ({
    "Review ID": r.id,
    "Charge ID": r.charge,
    "Payment Intent": r.payment_intent,
    "Open": r.open ? "yes" : "no",
    "Opened Reason": r.opened_reason,
  }));
  return `## Open Reviews\n${formatCSV(headers, rows)}`;
}

function formatValueListTable(entries: ValueListEntry[]): string {
  const headers = ["Fraud Type", "Count", "Actionable Count"];
  const rows: Record<string, string>[] = entries.map((e) => ({
    "Fraud Type": e.fraud_type,
    "Count": String(e.count),
    "Actionable Count": String(e.actionable_count),
  }));
  return `## EFW Fraud Type Breakdown (Value List Check)\n${formatCSV(headers, rows)}`;
}

// ─── Handler ─────────────────────────────────────────────────────

export const fraudEntityChargeEnrichmentHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as FraudEntityChargeEnrichmentParams;
  const limit = params.limit ?? 25;

  // Step 1: Fetch c1 + c2 + c3 in parallel
  const [r1, r2, r3] = await Promise.allSettled([
    fetchDisputes(ctx, params, limit),
    fetchEarlyFraudWarnings(ctx, params, limit),
    fetchReviews(ctx, params, limit),
  ]);

  // c1 is CRITICAL — raise on failure
  if (r1.status === "rejected") throw r1.reason;
  const disputesResp = r1.value;
  const disputes = disputesResp.data;

  // c2, c3 degrade gracefully
  const degraded: string[] = [];
  const earlyFraudWarnings = r2.status === "fulfilled" ? r2.value.data : [];
  if (r2.status === "rejected") degraded.push("RadarEFW");
  const reviews = r3.status === "fulfilled" ? r3.value.data : [];
  if (r3.status === "rejected") degraded.push("Review");

  // Step 2 (t2): Fetch charges for unique IDs from disputes
  const chargeMap = await buildChargeMap(ctx, disputes);

  // Steps t3, t4: Build correlation maps
  const efwByChargeId = buildEfwByChargeId(earlyFraudWarnings);
  const reviewByChargeId = buildReviewByChargeId(reviews);

  // Step t5: Enrich disputes
  const enrichedDisputes: EnrichedDispute[] = disputes.map((d) => ({
    ...d,
    chargeDetail: chargeMap.get(d.charge) ?? null,
    efwList: efwByChargeId.get(d.charge) ?? [],
    reviewList: reviewByChargeId.get(d.charge) ?? [],
    hasEfw: (efwByChargeId.get(d.charge)?.length ?? 0) > 0,
    inReview: (reviewByChargeId.get(d.charge) ?? []).some((r) => r.open === true),
  }));

  // Step t6: Sort DESC by created
  const sortedDisputes = [...enrichedDisputes].sort((a, b) => b.created - a.created);

  // Steps t7, t8: Aggregate
  const summary = computeSummary(sortedDisputes, earlyFraudWarnings, reviews);
  const valueListVerification = computeValueListVerification(
    earlyFraudWarnings,
    params.include_value_list_check ?? false,
  );

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const shownDisputes = sortedDisputes.slice(0, maxResults);
  const windowEnd = params.created_before ?? Math.floor(Date.now() / 1000);
  const contextLine = `Showing ${summary.totalDisputes} disputes with ${summary.totalEfwCount} EFW signals and ${summary.openReviewCount} open reviews — window: ${params.created_after} to ${windowEnd}`;

  const parts: string[] = [
    contextLine,
    "",
    formatSummarySection(summary),
    "",
    formatDisputesTable(shownDisputes),
    "",
    formatEFWTable(earlyFraudWarnings),
    "",
    formatOpenReviewsTable(reviews.filter((r) => r.open === true)),
  ];
  if (valueListVerification) parts.push("", formatValueListTable(valueListVerification));

  const { content: trimmed, pagination } = enforceTokenBudget(
    parts.join("\n"),
    budget,
    summary.totalDisputes,
    shownDisputes.length,
    0,
  );

  // Step 4: Hints
  const hints: string[] = [
    "Dispute status values: warning_needs_response, warning_under_review, warning_closed, needs_response, under_review, charge_refunded, won, lost",
    "Dispute reason values: bank_cannot_process, check_returned, credit_not_processed, customer_initiated, debit_not_authorized, duplicate, fraudulent, general, incorrect_account_details, insufficient_funds, product_not_received, product_unacceptable, subscription_canceled, unrecognized",
    "Early Fraud Warnings (EFW) are pre-dispute notifications from card networks — they typically precede formal chargebacks by 3 to 7 days; actionable=true means a Radar rule can act on this signal",
    "Reviews are Radar-flagged payments pending manual approval — open=true means the charge has not yet been approved or rejected and will not capture until resolved",
  ];
  if (summary.actionableEfwCount > 0) {
    hints.push(`${summary.actionableEfwCount} actionable EFW signals detected — consider adding implicated card fingerprints to a Radar block-list value list to prevent further fraudulent charges`);
  }
  if (summary.openReviewCount > 0) {
    hints.push(`${summary.openReviewCount} payments currently in Radar review queue — manual approval or rejection required before these charges capture`);
  }
  if (summary.totalExposureMinorUnits > 1000000) {
    const fmt = (summary.totalExposureMinorUnits / 100).toFixed(2);
    hints.push(`High exposure alert: ${fmt} ${summary.currency.toUpperCase()} across ${summary.totalDisputes} disputes — escalate to risk_ops_manager for threshold review`);
  }
  if (summary.disputesWithEfw > 0) {
    hints.push(`${summary.disputesWithEfw} disputes have correlated EFW signals — these represent confirmed fraud patterns with both a formal chargeback and a card-network early warning`);
  }
  if (disputesResp.has_more) {
    hints.push(`Result set truncated at ${limit} disputes — narrow the time window or reduce limit to ensure all signals are captured`);
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};

void FraudEntityChargeEnrichmentInput;
