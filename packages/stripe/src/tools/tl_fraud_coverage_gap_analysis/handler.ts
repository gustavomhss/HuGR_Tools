import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { FraudCoverageGapAnalysisInput } from "./schema.js";
import type {
  FraudCoverageGapAnalysisParams,
  ChargeRecord,
  ChargeResponse,
  ChargeMetrics,
  DisputeRecord,
  DisputeResponse,
  DisputeMetrics,
  ReasonCount,
  EfwRecord,
  EfwResponse,
  RadarCoverageMetrics,
  EfwByType,
  RuleRecommendation,
  GapSummary,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults, livemodeMixWarning } from "../../adapter/stripe-output.js";
import { noDataError } from "../../adapter/stripe-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchCharges(
  ctx: ToolContext<StripeClient>,
  params: FraudCoverageGapAnalysisParams,
): Promise<ChargeResponse> {
  const qp: Record<string, string> = {
    "created[gte]": String(params.created_gte),
    "created[lte]": String(params.created_lte),
    "limit": String(params.limit ?? 100),
  };
  if (params.currency != null) qp["currency"] = params.currency;
  return ctx.provider.get<ChargeResponse>("/v1/charges", qp);
}

async function fetchEarlyFraudWarnings(
  ctx: ToolContext<StripeClient>,
  params: FraudCoverageGapAnalysisParams,
): Promise<EfwResponse> {
  const qp: Record<string, string> = {
    "created[gte]": String(params.created_gte),
    "created[lte]": String(params.created_lte),
    "limit": String(params.limit ?? 100),
  };
  return ctx.provider.get<EfwResponse>("/v1/radar/early_fraud_warnings", qp);
}

async function fetchDisputes(
  ctx: ToolContext<StripeClient>,
  params: FraudCoverageGapAnalysisParams,
): Promise<DisputeResponse> {
  const qp: Record<string, string> = {
    "created[gte]": String(params.created_gte),
    "created[lte]": String(params.created_lte),
    "limit": String(params.limit ?? 100),
  };
  return ctx.provider.get<DisputeResponse>("/v1/disputes", qp);
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeChargeMetrics(charges: ChargeRecord[], hasTruncation: boolean): ChargeMetrics {
  const totalChargeCount = charges.length;
  const totalChargeAmount = charges.reduce((sum, c) => sum + c.amount, 0);
  const currencyBreakdown = new Map<string, { count: number; amount: number }>();
  for (const charge of charges) {
    const g = currencyBreakdown.get(charge.currency) ?? { count: 0, amount: 0 };
    currencyBreakdown.set(charge.currency, { count: g.count + 1, amount: g.amount + charge.amount });
  }
  return { totalChargeCount, totalChargeAmount, currencyBreakdown, hasTruncation };
}

function computeDisputeMetrics(
  disputes: DisputeRecord[],
  totalChargeCount: number,
  hasTruncation: boolean,
): DisputeMetrics {
  const disputeCount = disputes.length;
  const disputeAmount = disputes.reduce((sum, d) => sum + d.amount, 0);
  const disputeRate = totalChargeCount > 0
    ? parseFloat((disputeCount / totalChargeCount).toFixed(4))
    : 0;
  const visaThresholdBreached = disputeRate > 0.001;
  const reasonMap = new Map<string, { count: number; amount: number }>();
  for (const d of disputes) {
    const e = reasonMap.get(d.reason) ?? { count: 0, amount: 0 };
    reasonMap.set(d.reason, { count: e.count + 1, amount: e.amount + d.amount });
  }
  const disputeReasonMap: ReasonCount[] = [...reasonMap.entries()]
    .map(([reason, { count, amount }]) => ({ reason, count, amount }))
    .sort((a, b) => b.count - a.count);
  const disputedChargeIdSet = new Set<string>(
    disputes.filter((d): d is DisputeRecord & { charge: string } => d.charge != null).map(d => d.charge),
  );
  return { disputeCount, disputeAmount, disputeRate, visaThresholdBreached, disputeReasonMap, disputedChargeIdSet, hasTruncation };
}

function computeRadarCoverage(
  efws: EfwRecord[],
  chargeIdSet: Set<string>,
  disputedChargeIdSet: Set<string>,
  totalChargeCount: number,
  hasTruncation: boolean,
): RadarCoverageMetrics {
  const efwCount = efws.length;
  const efwChargeIdSet = new Set<string>(
    efws.filter((e): e is EfwRecord & { charge: string } => e.charge != null).map(e => e.charge),
  );
  const radaredChargesCount = [...efwChargeIdSet].filter(id => chargeIdSet.has(id)).length;
  const radarCoveragePct = totalChargeCount > 0
    ? parseFloat((radaredChargesCount / totalChargeCount).toFixed(4))
    : 0;
  const disputedWithEFW = [...disputedChargeIdSet].filter(id => efwChargeIdSet.has(id)).length;
  const disputedWithoutEFW = disputedChargeIdSet.size - disputedWithEFW;
  const typeMap = new Map<string, number>();
  for (const e of efws) typeMap.set(e.fraud_type, (typeMap.get(e.fraud_type) ?? 0) + 1);
  const efwByType: EfwByType[] = [...typeMap.entries()]
    .map(([fraud_type, count]) => ({ fraud_type, count }))
    .sort((a, b) => b.count - a.count);
  return { efwCount, radaredChargesCount, radarCoveragePct, disputedWithEFW, disputedWithoutEFW, efwByType, hasTruncation };
}

function computeGapSummary(dm: DisputeMetrics, rm: RadarCoverageMetrics): GapSummary {
  const gapScore = dm.disputeCount > 0
    ? parseFloat((rm.disputedWithoutEFW / dm.disputeCount).toFixed(4))
    : 0;
  const coverageRisk: "LOW_RISK" | "MODERATE_RISK" | "HIGH_RISK" =
    gapScore < 0.10 ? "LOW_RISK" : gapScore < 0.25 ? "MODERATE_RISK" : "HIGH_RISK";
  const recs: RuleRecommendation[] = [];
  if (dm.visaThresholdBreached) {
    recs.push({
      priority: "CRITICAL",
      text: `Dispute rate ${(dm.disputeRate * 100).toFixed(2)}% exceeds Visa 0.1% threshold — immediate Radar rule tightening required to avoid monitoring program enrollment.`,
    });
  }
  if (gapScore > 0.25) {
    recs.push({
      priority: "HIGH",
      text: `Radar covered only ${((1 - gapScore) * 100).toFixed(1)}% of disputed charges — review block list rules for top dispute reason codes.`,
    });
  }
  const efwFraudTypes = new Set(rm.efwByType.map(e => e.fraud_type));
  for (const { reason, count } of dm.disputeReasonMap.slice(0, 3)) {
    if (!efwFraudTypes.has(reason)) {
      recs.push({
        priority: "MEDIUM",
        text: `No Radar EFW observed for dispute reason '${reason}' (${count} disputes) — consider adding a Radar rule targeting this pattern.`,
      });
    }
  }
  return { gapScore, coverageRisk, ruleRecommendations: recs, visaThresholdBreached: dm.visaThresholdBreached };
}

function sortRecommendations(recs: RuleRecommendation[]): RuleRecommendation[] {
  const order: Record<string, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2 };
  return [...recs].sort((a, b) => (order[a.priority] ?? 3) - (order[b.priority] ?? 3));
}

// ─── Format helpers ──────────────────────────────────────────────

function buildKVPairs(cm: ChargeMetrics, dm: DisputeMetrics, rm: RadarCoverageMetrics, gs: GapSummary): string {
  return [
    "## Coverage Gap Summary",
    `Coverage Risk: ${gs.coverageRisk}`,
    `Gap Score: ${(gs.gapScore * 100).toFixed(2)}%`,
    `Total Charges: ${cm.totalChargeCount}`,
    `Total Charge Amount: ${cm.totalChargeAmount}`,
    `Disputes: ${dm.disputeCount}`,
    `Dispute Rate: ${(dm.disputeRate * 100).toFixed(2)}%`,
    `Visa Threshold Breached: ${gs.visaThresholdBreached ? "YES" : "NO"}`,
    `EFWs in Period: ${rm.efwCount}`,
    `Disputed with EFW: ${rm.disputedWithEFW}`,
    `Disputed without EFW: ${rm.disputedWithoutEFW}`,
  ].join("\n");
}

function buildDisputeRateTable(cm: ChargeMetrics, dm: DisputeMetrics): string {
  const headers = ["Metric", "Value", "Visa Threshold", "Status"];
  const rows: Record<string, string>[] = [
    { "Metric": "Dispute Rate", "Value": `${(dm.disputeRate * 100).toFixed(2)}%`, "Visa Threshold": "0.10%", "Status": dm.visaThresholdBreached ? "BREACHED" : "OK" },
    { "Metric": "Charge Count", "Value": String(cm.totalChargeCount), "Visa Threshold": "—", "Status": "—" },
    { "Metric": "Dispute Count", "Value": String(dm.disputeCount), "Visa Threshold": "—", "Status": "—" },
  ];
  return `## Dispute Rate Analysis\n${formatCSV(headers, rows)}`;
}

function buildRadarCoverageTable(cm: ChargeMetrics, rm: RadarCoverageMetrics): string {
  const headers = ["Category", "Charge Count", "% of Total", "EFW Coverage"];
  const pct = (n: number, total: number) => total > 0 ? `${(n / total * 100).toFixed(2)}%` : "—";
  const withoutEfw = cm.totalChargeCount - rm.radaredChargesCount;
  const rows: Record<string, string>[] = [
    { "Category": "Total Charges in Window", "Charge Count": String(cm.totalChargeCount), "% of Total": "100.00%", "EFW Coverage": "—" },
    { "Category": "Charges with EFW", "Charge Count": String(rm.radaredChargesCount), "% of Total": pct(rm.radaredChargesCount, cm.totalChargeCount), "EFW Coverage": "COVERED" },
    { "Category": "Charges without EFW", "Charge Count": String(withoutEfw), "% of Total": pct(withoutEfw, cm.totalChargeCount), "EFW Coverage": "—" },
    { "Category": "Disputed with EFW", "Charge Count": String(rm.disputedWithEFW), "% of Total": "—", "EFW Coverage": "COVERED" },
    { "Category": "Disputed without EFW", "Charge Count": String(rm.disputedWithoutEFW), "% of Total": "—", "EFW Coverage": "GAP" },
  ];
  return `## Radar Coverage Breakdown\n${formatCSV(headers, rows)}`;
}

function buildDisputeReasonTable(dm: DisputeMetrics, rm: RadarCoverageMetrics, maxRows: number): string {
  const headers = ["Reason", "Dispute Count", "Dispute Amount", "EFW Covered", "Gap Flag"];
  const efwFraudTypes = new Set(rm.efwByType.map(e => e.fraud_type));
  const rows: Record<string, string>[] = dm.disputeReasonMap.slice(0, maxRows).map(({ reason, count, amount }) => ({
    "Reason": reason,
    "Dispute Count": String(count),
    "Dispute Amount": String(amount),
    "EFW Covered": efwFraudTypes.has(reason) ? "YES" : "NO",
    "Gap Flag": efwFraudTypes.has(reason) ? "OK" : "GAP",
  }));
  return `## Dispute Reason Distribution\n${formatCSV(headers, rows)}`;
}

function buildRecommendationsList(recs: RuleRecommendation[]): string {
  if (recs.length === 0) {
    return "## Rule Tuning Recommendations\nNo recommendations — fraud coverage metrics are within acceptable thresholds.";
  }
  return `## Rule Tuning Recommendations\n${recs.map(r => `- [${r.priority}] ${r.text}`).join("\n")}`;
}

function buildContent(
  cm: ChargeMetrics,
  dm: DisputeMetrics,
  rm: RadarCoverageMetrics,
  gs: GapSummary,
  sortedRecs: RuleRecommendation[],
  params: FraudCoverageGapAnalysisParams,
  maxRows: number,
): string {
  const createdGteIso = new Date(params.created_gte * 1000).toISOString().slice(0, 10);
  const createdLteIso = new Date(params.created_lte * 1000).toISOString().slice(0, 10);
  const disputeRatePct = (dm.disputeRate * 100).toFixed(2);
  const gapScorePct = (gs.gapScore * 100).toFixed(2);
  const contextLine = `Fraud coverage gap analysis for ${cm.totalChargeCount} charges from ${createdGteIso} to ${createdLteIso} — dispute rate: ${disputeRatePct}%, Radar gap score: ${gapScorePct}%, coverage risk: ${gs.coverageRisk}`;
  return [
    contextLine,
    "",
    buildKVPairs(cm, dm, rm, gs),
    "",
    buildDisputeRateTable(cm, dm),
    "",
    buildRadarCoverageTable(cm, rm),
    "",
    buildDisputeReasonTable(dm, rm, maxRows),
    "",
    buildRecommendationsList(sortedRecs),
  ].join("\n");
}

function buildHints(
  gs: GapSummary,
  rm: RadarCoverageMetrics,
  chargesHasMore: boolean,
  efwHasMore: boolean,
  disputesHasMore: boolean,
  limit: number,
  dm: DisputeMetrics,
): string[] {
  const hints: string[] = [
    "Visa dispute rate threshold: >0.1% triggers the Visa monitoring program; >0.9% triggers the Visa high-dispute program with significant fines.",
    "Radar Early Fraud Warnings (EFWs) are issued by card networks before a formal dispute — EFW presence means Radar detected the risk signal.",
    "dispute_rate = dispute_count / total_charge_count (count-based, not amount-based). This matches Visa's threshold calculation methodology.",
    "EFW charge field may be null when the EFW is linked only via payment_intent — such EFWs are counted in efwCount but excluded from the charge-level coverage join, which may cause slight overestimation of the gap score.",
  ];
  if (gs.visaThresholdBreached) {
    hints.push(`ALERT: Dispute rate ${(dm.disputeRate * 100).toFixed(2)}% exceeds the Visa 0.1% threshold. Immediate Radar rule review is required to avoid enrollment in the Visa dispute monitoring program.`);
  }
  if (gs.gapScore > 0.25) {
    hints.push(`High coverage gap detected: ${(gs.gapScore * 100).toFixed(2)}% of disputed charges had no prior Radar Early Fraud Warning. Review block list rules and consider tightening velocity rules for the top dispute reason codes.`);
  }
  if (chargesHasMore || efwHasMore || disputesHasMore) {
    hints.push(`WARNING: One or more result sets were truncated at limit=${limit}. Metrics reflect only the first ${limit} records per entity. Increase the limit or narrow the date range for accurate rates.`);
  }
  if (rm.efwCount === 0) {
    hints.push("No Radar Early Fraud Warnings found in this period. Verify that Radar is enabled and rules are active for this account — zero EFWs may indicate a configuration gap.");
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const fraudCoverageGapAnalysisHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as FraudCoverageGapAnalysisParams;
  const mode = params.mode ?? "both";
  const emptyEfw: EfwResponse = { data: [], has_more: false };
  const emptyDisputes: DisputeResponse = { data: [], has_more: false };

  const [chargesResult, efwResult, disputesResult] = await Promise.allSettled([
    fetchCharges(ctx, params),
    mode !== "dispute_rate" ? fetchEarlyFraudWarnings(ctx, params) : Promise.resolve(emptyEfw),
    mode !== "radar_tuning" ? fetchDisputes(ctx, params) : Promise.resolve(emptyDisputes),
  ]);

  if (chargesResult.status === "rejected") throw chargesResult.reason;
  if (efwResult.status === "rejected") throw efwResult.reason;
  if (disputesResult.status === "rejected") throw disputesResult.reason;

  const chargesResp = chargesResult.value;
  const efwResp = efwResult.value;
  const disputesResp = disputesResult.value;
  if (!chargesResp?.data) {
    throw noDataError("Charge", "analysis window — Stripe returned no data array");
  }
  const charges = chargesResp.data;

  if (charges.length === 0) throw noDataError("Charge", "analysis window");

  const chargeIdSet = new Set<string>(charges.map(c => c.id));
  const chargeMetrics = computeChargeMetrics(charges, chargesResp.has_more);
  const disputeMetrics = computeDisputeMetrics(disputesResp.data, chargeMetrics.totalChargeCount, disputesResp.has_more);
  const radarMetrics = computeRadarCoverage(efwResp.data, chargeIdSet, disputeMetrics.disputedChargeIdSet, chargeMetrics.totalChargeCount, efwResp.has_more);
  const gapSummary = computeGapSummary(disputeMetrics, radarMetrics);
  const sortedRecs = sortRecommendations(gapSummary.ruleRecommendations);

  const budget = getTokenBudget("concise", ctx.env);
  const maxRows = getMaxResults("concise");
  const content = buildContent(chargeMetrics, disputeMetrics, radarMetrics, gapSummary, sortedRecs, params, maxRows);

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, chargeMetrics.totalChargeCount, chargeMetrics.totalChargeCount, 0,
  );

  const baseHints = buildHints(
    gapSummary, radarMetrics,
    chargesResp.has_more, efwResp.has_more, disputesResp.has_more,
    params.limit ?? 100, disputeMetrics,
  );
  const livemodeWarn = livemodeMixWarning(chargesResp.data as unknown[]);
  const hints = livemodeWarn ? [...baseHints, livemodeWarn] : baseHints;

  return { content: trimmed, hints, pagination };
};

void FraudCoverageGapAnalysisInput;
