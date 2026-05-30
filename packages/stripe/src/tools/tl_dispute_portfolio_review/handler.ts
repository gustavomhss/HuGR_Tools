import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { DisputePortfolioReviewInput } from "./schema.js";
import type {
  DisputePortfolioReviewParams,
  IssuingDispute,
  IssuingTransaction,
  IssuingDisputeDetail,
  EnrichedDispute,
  MerchantData,
  PortfolioMetrics,
  StripeListResponse,
} from "./types.js";
import { formatCSV } from "../../adapter/stripe-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults, livemodeMixWarning } from "../../adapter/stripe-output.js";
import { noDataError, isFeatureNotActivatedError, featureNotActivatedResult } from "../../adapter/stripe-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchDisputes(
  ctx: ToolContext<StripeClient>,
  params: DisputePortfolioReviewParams,
): Promise<StripeListResponse<IssuingDispute>> {
  const qp: Record<string, string> = { limit: String(params.limit ?? 100) };
  if (params.status != null) qp["status"] = params.status;
  if (params.created_gte != null) qp["created[gte]"] = String(params.created_gte);
  if (params.created_lte != null) qp["created[lte]"] = String(params.created_lte);
  return ctx.provider.get<StripeListResponse<IssuingDispute>>("/v1/issuing/disputes", qp);
}

async function fetchTransactions(
  ctx: ToolContext<StripeClient>,
  params: DisputePortfolioReviewParams,
): Promise<StripeListResponse<IssuingTransaction>> {
  const qp: Record<string, string> = { limit: String(params.limit ?? 100) };
  if (params.created_gte != null) qp["created[gte]"] = String(params.created_gte);
  if (params.created_lte != null) qp["created[lte]"] = String(params.created_lte);
  return ctx.provider.get<StripeListResponse<IssuingTransaction>>("/v1/issuing/transactions", qp);
}

async function fetchDisputeDetail(
  ctx: ToolContext<StripeClient>,
  disputeId: string,
): Promise<IssuingDisputeDetail> {
  return ctx.provider.get<IssuingDisputeDetail>(`/v1/issuing/disputes/${disputeId}`, {});
}

// ─── Transform helpers ───────────────────────────────────────────

function buildTransactionMap(txs: IssuingTransaction[]): Map<string, IssuingTransaction> {
  const map = new Map<string, IssuingTransaction>();
  for (const tx of txs) { map.set(tx.id, tx); }
  return map;
}

function findMostUrgentId(disputes: IssuingDispute[]): string {
  const now = Date.now();
  const scored = disputes.map((d) => ({
    id: d.id,
    daysRemaining: Math.floor(((d.created + 120 * 86400) * 1000 - now) / 86400000),
    amount: d.amount,
  }));
  scored.sort((a, b) =>
    a.daysRemaining !== b.daysRemaining
      ? a.daysRemaining - b.daysRemaining
      : b.amount - a.amount,
  );
  return scored[0]?.id ?? disputes[0]?.id ?? "";
}

function enrichDisputes(
  disputes: IssuingDispute[],
  txMap: Map<string, IssuingTransaction>,
  now: number,
): EnrichedDispute[] {
  return disputes.map((d) => {
    const tx = txMap.get(d.transaction);
    const merchant: MerchantData | null = tx
      ? {
          name: tx.merchant_data.name,
          category: tx.merchant_data.category,
          city: tx.merchant_data.city,
          country: tx.merchant_data.country,
        }
      : null;
    const originalAmount = tx ? tx.amount : null;
    const deadlineTs = (d.created + 120 * 86400) * 1000;
    const daysRemaining = Math.floor((deadlineTs - now) / 86400000);
    const urgency: "URGENT" | "WARNING" | "OK" =
      daysRemaining <= 14 ? "URGENT" : daysRemaining <= 30 ? "WARNING" : "OK";
    return { ...d, merchant, originalAmount, deadlineTs, daysRemaining, urgency };
  });
}

function computePortfolioMetrics(disputes: EnrichedDispute[]): PortfolioMetrics {
  const statusBreakdown = { unsubmitted: 0, submitted: 0, won: 0, lost: 0, expired: 0 };
  let wonTotal = 0, lostTotal = 0, urgentCount = 0, warningCount = 0;
  for (const d of disputes) {
    if (d.status === "unsubmitted") statusBreakdown.unsubmitted++;
    else if (d.status === "submitted") statusBreakdown.submitted++;
    else if (d.status === "won") { statusBreakdown.won++; wonTotal += d.amount; }
    else if (d.status === "lost") { statusBreakdown.lost++; lostTotal += d.amount; }
    else if (d.status === "expired") statusBreakdown.expired++;
    if (d.urgency === "URGENT") urgentCount++;
    else if (d.urgency === "WARNING") warningCount++;
  }
  const resolved = statusBreakdown.won + statusBreakdown.lost;
  const winRate = resolved > 0 ? Math.round((statusBreakdown.won / resolved) * 1000) / 10 : null;
  return { totalDisputes: disputes.length, statusBreakdown, wonTotal, lostTotal, winRate, urgentCount, warningCount };
}

function applyDetailEvidence(
  sorted: EnrichedDispute[],
  detail: IssuingDisputeDetail | null,
): EnrichedDispute[] {
  if (detail === null || sorted.length === 0) return sorted;
  return sorted.map((d, i) => (i === 0 ? { ...d, evidence: detail.evidence } : d));
}

// ─── Output builders ─────────────────────────────────────────────

function buildSummarySection(m: PortfolioMetrics): string {
  const lines = [
    `Total Disputes: ${m.totalDisputes}`,
    `Unsubmitted: ${m.statusBreakdown.unsubmitted}`,
    `Submitted: ${m.statusBreakdown.submitted}`,
    `Won: ${m.statusBreakdown.won}`,
    `Lost: ${m.statusBreakdown.lost}`,
    `Expired: ${m.statusBreakdown.expired}`,
    `Won Total (USD): $${(m.wonTotal / 100).toFixed(2)}`,
    `Lost Total (USD): $${(m.lostTotal / 100).toFixed(2)}`,
    `Win Rate: ${m.winRate !== null ? m.winRate.toFixed(1) + "%" : "N/A"}`,
    `Urgent (≤14 days): ${m.urgentCount}`,
    `Warning (≤30 days): ${m.warningCount}`,
  ];
  return `## Portfolio Summary\n${lines.join("\n")}`;
}

function buildDisputesTable(disputes: EnrichedDispute[]): string {
  if (disputes.length === 0) return "## Disputes by Deadline\nNo disputes in portfolio.";
  const headers = [
    "ID", "Status", "Urgency", "Merchant", "Amount (USD)",
    "Currency", "Deadline (est.)", "Days Remaining", "Evidence Reason",
  ];
  const rows: Record<string, string>[] = disputes.map((d) => ({
    "ID": d.id,
    "Status": d.status,
    "Urgency": d.urgency,
    "Merchant": d.merchant?.name ?? "N/A",
    "Amount (USD)": (d.amount / 100).toFixed(2),
    "Currency": d.currency.toUpperCase(),
    "Deadline (est.)": new Date(d.deadlineTs).toISOString().split("T")[0] ?? "",
    "Days Remaining": String(d.daysRemaining),
    "Evidence Reason": d.evidence.reason,
  }));
  return `## Disputes by Deadline\n${formatCSV(headers, rows)}`;
}

function buildEvidenceSection(top: EnrichedDispute | null): string {
  if (top === null) return "## Top Priority Dispute — Evidence Detail\nNo disputes in portfolio.";
  const ev = top.evidence;
  const lines = [
    `ID: ${top.id}`,
    `Status: ${top.status}`,
    `Amount (USD): $${(top.amount / 100).toFixed(2)}`,
    `Currency: ${top.currency.toUpperCase()}`,
    `Evidence Reason: ${ev.reason}`,
    `Days Remaining: ${top.daysRemaining}`,
    `Urgency: ${top.urgency}`,
  ];
  if (ev.fraudulent?.explanation != null) {
    lines.push(`Explanation: ${ev.fraudulent.explanation}`);
  }
  if (ev.canceled?.cancellation_reason != null) {
    lines.push(`Cancellation Reason: ${ev.canceled.cancellation_reason}`);
  }
  if (ev.not_received?.expected_at != null) {
    const dateStr = new Date(ev.not_received.expected_at * 1000).toISOString().split("T")[0] ?? "";
    lines.push(`Expected Delivery: ${dateStr}`);
  }
  if (ev.other?.explanation != null) {
    lines.push(`Other Explanation: ${ev.other.explanation}`);
  }
  return `## Top Priority Dispute — Evidence Detail\n${lines.join("\n")}`;
}

function buildHints(m: PortfolioMetrics, degraded: string[]): string[] {
  const hints: string[] = [
    "Dispute deadline is approximately 120 days from the original transaction created timestamp. This is a DERIVED value — no native deadline field exists in the Stripe Issuing Disputes API (MISSING_OPERATION for filterable deadline).",
    "Dispute amounts are in the smallest currency unit (cents for USD, pence for GBP). Amount column values are divided by 100 for display.",
    "Dispute status lifecycle: unsubmitted → submitted → won | lost | expired. Only unsubmitted disputes can still have evidence added and submitted.",
    "Stripe list endpoints return up to 100 disputes per request (limit=100 default). Use created_gte and created_lte to scope the review window if the portfolio exceeds 100 disputes.",
  ];
  if (m.urgentCount > 0) {
    hints.push(
      `${m.urgentCount} dispute(s) are within 14 days of their estimated 120-day submission deadline and require immediate evidence submission to avoid expiry.`,
    );
  }
  if (m.statusBreakdown.expired > 0) {
    hints.push(
      `${m.statusBreakdown.expired} dispute(s) have expired without submission — review your evidence collection and submission workflow to prevent future expirations.`,
    );
  }
  if (m.winRate !== null && m.winRate < 50) {
    hints.push(
      `Win rate is below 50% (${m.winRate.toFixed(1)}%). Review the quality and completeness of submitted dispute evidence for improvement opportunities.`,
    );
  }
  if (degraded.length > 0) {
    hints.push(
      `Partial data: ${degraded.join(", ")} API(s) unavailable. Merchant enrichment and/or evidence detail may be missing.`,
    );
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const disputePortfolioReviewHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as DisputePortfolioReviewParams;

  // Step 1: Fetch c1 (CRITICAL) — throws on failure
  let disputesResp: StripeListResponse<IssuingDispute>;
  try {
    disputesResp = await fetchDisputes(ctx, params);
  } catch (err) {
    const activationMsg = isFeatureNotActivatedError(err);
    if (activationMsg) return featureNotActivatedResult("Dispute Portfolio Review", activationMsg);
    throw err;
  }
  if (!disputesResp?.data) {
    throw noDataError("IssuingDispute", "dispute portfolio review — Stripe returned no data array");
  }
  const disputes = disputesResp.data;

  // Pre-compute urgentId for c3 call (sort by deadline to find most urgent)
  const urgentId = disputes.length > 0 ? findMostUrgentId(disputes) : null;

  // Step 2: Fetch c2 and c3 in parallel (ENRICHMENT — degrade gracefully)
  const [txResult, detailResult] = await Promise.allSettled([
    fetchTransactions(ctx, params),
    urgentId != null ? fetchDisputeDetail(ctx, urgentId) : Promise.resolve(null),
  ]);

  const transactions = txResult.status === "fulfilled" ? txResult.value.data : [];
  const disputeDetail = detailResult.status === "fulfilled" ? detailResult.value : null;
  const degraded: string[] = [];
  if (txResult.status === "rejected") degraded.push("IssuingTransaction");
  if (detailResult.status === "rejected") degraded.push("IssuingDisputeDetail");

  // Step 3: Transform (t2–t7)
  const transactionMap = buildTransactionMap(transactions);
  const now = Date.now();
  const enriched = enrichDisputes(disputes, transactionMap, now);
  const sorted = [...enriched].sort((a, b) => {
    const diff = a.daysRemaining - b.daysRemaining;
    return diff !== 0 ? diff : b.amount - a.amount;
  });
  const portfolioMetrics = computePortfolioMetrics(sorted);
  const finalDisputes = applyDetailEvidence(sorted, disputeDetail);

  // Step 4: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = finalDisputes.length;
  const shown = finalDisputes.slice(0, maxResults);
  const { winRate } = portfolioMetrics;
  const contextLine =
    `Showing ${total} disputes — ${portfolioMetrics.urgentCount} urgent (≤14 days), ` +
    `${portfolioMetrics.warningCount} warning (≤30 days), ` +
    `win rate: ${winRate !== null ? winRate.toFixed(1) + "%" : "N/A"}`;

  const content = [
    contextLine,
    buildSummarySection(portfolioMetrics),
    buildDisputesTable(shown),
    buildEvidenceSection(finalDisputes[0] ?? null),
  ].join("\n\n");

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, total, shown.length, 0,
  );

  // Step 5: Hints
  const baseHints = buildHints(portfolioMetrics, degraded);
  const livemodeWarn = livemodeMixWarning(disputes as unknown[]);
  const hints = livemodeWarn ? [...baseHints, livemodeWarn] : baseHints;

  return { content: trimmed, hints, pagination };
};

void DisputePortfolioReviewInput;
void noDataError;
