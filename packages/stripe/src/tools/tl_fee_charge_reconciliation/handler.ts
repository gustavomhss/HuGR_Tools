import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { FeeChargeReconciliationInput } from "./schema.js";
import type {
  FeeChargeReconciliationParams,
  StripeListResponse,
  ApplicationFee,
  ChargeData,
  AccountData,
  FeeRefund,
  EnrichedFee,
  AnnotatedGapFee,
  ReconciliationSummary,
  SummaryWithAccount,
  DailyBucket,
} from "./types.js";
import { formatCSV } from "../../adapter/stripe-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/stripe-output.js";

// ─── Constants ───────────────────────────────────────────────────

const STATIC_HINTS: string[] = [
  "ApplicationFee amounts are in the smallest currency unit (e.g. cents for USD, pence for GBP)",
  "A gap fee is an ApplicationFee with no corresponding Charge found in the fetched date window — verify the charge was created within the selected range before escalating",
  "amount_refunded on ApplicationFee tracks fee refunds only, not the refund of the originating charge amount",
  "Use engineering mode for charge-level gap analysis with refund inspection; use finance mode for aggregated daily revenue review",
];

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchApplicationFees(
  ctx: ToolContext<StripeClient>,
  params: FeeChargeReconciliationParams,
): Promise<StripeListResponse<ApplicationFee>> {
  const qp: Record<string, string> = {
    "created[gte]": String(params.date_from),
    "created[lte]": String(params.date_to),
    "limit": String(params.limit ?? 100),
  };
  if (params.account_id != null) qp["account"] = params.account_id;
  if (params.currency != null) qp["currency"] = params.currency;
  return ctx.provider.get<StripeListResponse<ApplicationFee>>("/v1/application_fees", qp);
}

async function fetchCharges(
  ctx: ToolContext<StripeClient>,
  params: FeeChargeReconciliationParams,
): Promise<StripeListResponse<ChargeData>> {
  const qp: Record<string, string> = {
    "created[gte]": String(params.date_from),
    "created[lte]": String(params.date_to),
    "limit": String(params.limit ?? 100),
  };
  return ctx.provider.get<StripeListResponse<ChargeData>>("/v1/charges", qp);
}

async function fetchAccount(
  ctx: ToolContext<StripeClient>,
  accountId: string,
): Promise<AccountData> {
  return ctx.provider.get<AccountData>(`/v1/accounts/${accountId}`, {});
}

async function fetchFeeRefunds(
  ctx: ToolContext<StripeClient>,
  feeId: string,
): Promise<StripeListResponse<FeeRefund>> {
  return ctx.provider.get<StripeListResponse<FeeRefund>>(
    `/v1/application_fees/${feeId}/refunds`,
    { limit: "10" },
  );
}

async function fetchGapFeeRefundMap(
  ctx: ToolContext<StripeClient>,
  gapFees: EnrichedFee[],
): Promise<Map<string, FeeRefund[]>> {
  const capped = gapFees.slice(0, 20);
  const refundMap = new Map<string, FeeRefund[]>();
  for (let i = 0; i < capped.length; i += 5) {
    const batch = capped.slice(i, i + 5);
    const settled = await Promise.allSettled(
      batch.map(ef => fetchFeeRefunds(ctx, ef.fee.id)),
    );
    for (let j = 0; j < batch.length; j++) {
      const feeId = batch[j]!.fee.id;
      const r = settled[j]!;
      refundMap.set(feeId, r.status === "fulfilled" ? (r.value.data ?? []) : []);
    }
  }
  return refundMap;
}

// ─── Compute / Derive helpers ────────────────────────────────────

function mostFrequentValue(arr: string[]): string {
  const counts = new Map<string, number>();
  for (const val of arr) counts.set(val, (counts.get(val) ?? 0) + 1);
  let maxCount = 0;
  let maxVal = arr[0] ?? "usd";
  for (const [val, count] of counts) {
    if (count > maxCount) { maxCount = count; maxVal = val; }
  }
  return maxVal;
}

function buildChargeMap(charges: ChargeData[]): Map<string, ChargeData> {
  return new Map(charges.map(c => [c.id, c]));
}

function computeSummary(
  enrichedFees: EnrichedFee[],
  gapFees: EnrichedFee[],
  params: FeeChargeReconciliationParams,
): ReconciliationSummary {
  const totalAmount = enrichedFees.reduce((sum, ef) => sum + ef.fee.amount, 0);
  const totalRefunded = enrichedFees.reduce((sum, ef) => sum + ef.fee.amount_refunded, 0);
  const gapAmount = gapFees.reduce((sum, ef) => sum + ef.fee.amount, 0);
  const dominantCurrency = params.currency
    ?? mostFrequentValue(enrichedFees.map(ef => ef.fee.currency));
  return {
    totalFees: enrichedFees.length,
    totalAmount,
    totalRefunded,
    netRevenue: totalAmount - totalRefunded,
    gapCount: gapFees.length,
    gapAmount,
    matchedCount: enrichedFees.length - gapFees.length,
    dominantCurrency,
  };
}

function deriveAccountLabel(
  account: AccountData | null,
  accountId: string | undefined,
): string {
  if (!accountId) return "All connected accounts";
  if (!account) return accountId;
  return `${account.email ?? account.id} (${account.business_type ?? "unknown"})`;
}

function deriveRefundStatus(
  fee: ApplicationFee,
): "FULLY_REFUNDED" | "PARTIALLY_REFUNDED" | "UNREFUNDED" {
  if (fee.refunded) return "FULLY_REFUNDED";
  if (fee.amount_refunded > 0) return "PARTIALLY_REFUNDED";
  return "UNREFUNDED";
}

function annotateGapFees(
  gapFees: EnrichedFee[],
  refundMap: Map<string, FeeRefund[]>,
): AnnotatedGapFee[] {
  return gapFees.map(ef => {
    const fee = ef.fee;
    return {
      id: fee.id,
      amount: fee.amount,
      amountRefunded: fee.amount_refunded,
      currency: fee.currency,
      account: fee.account,
      chargeRef: fee.charge ?? fee.originating_transaction ?? "MISSING",
      created: fee.created,
      refundStatus: deriveRefundStatus(fee),
      refunds: refundMap.get(fee.id) ?? [],
    };
  });
}

function groupByDate(enrichedFees: EnrichedFee[]): DailyBucket[] {
  const buckets = new Map<string, DailyBucket>();
  for (const ef of enrichedFees) {
    const dateKey = new Date(ef.fee.created * 1000).toISOString().slice(0, 10);
    const existing = buckets.get(dateKey);
    if (existing) {
      existing.feeCount++;
      existing.totalAmount += ef.fee.amount;
      existing.totalRefunded += ef.fee.amount_refunded;
      existing.netRevenue = existing.totalAmount - existing.totalRefunded;
    } else {
      buckets.set(dateKey, {
        date: dateKey,
        feeCount: 1,
        totalAmount: ef.fee.amount,
        totalRefunded: ef.fee.amount_refunded,
        netRevenue: ef.fee.amount - ef.fee.amount_refunded,
        currency: ef.fee.currency,
      });
    }
  }
  return Array.from(buckets.values()).sort((a, b) => a.date.localeCompare(b.date));
}

// ─── Output builders ─────────────────────────────────────────────

function buildSummaryKV(
  s: SummaryWithAccount,
  dateFrom: number,
  dateTo: number,
): string {
  const fromDate = new Date(dateFrom * 1000).toISOString().slice(0, 10);
  const toDate = new Date(dateTo * 1000).toISOString().slice(0, 10);
  const cur = s.dominantCurrency.toUpperCase();
  return [
    "## Fee Revenue Summary",
    `Account:       ${s.accountLabel}`,
    `Period:        ${fromDate} to ${toDate}`,
    `Total Fees:    ${s.totalFees}`,
    `Total Amount:  ${s.totalAmount} ${cur}`,
    `Refunded:      ${s.totalRefunded} ${cur}`,
    `Net Revenue:   ${s.netRevenue} ${cur}`,
    `Gap Count:     ${s.gapCount}`,
    `Matched:       ${s.matchedCount}`,
  ].join("\n");
}

function buildEngineeringContent(
  annotatedGapFees: AnnotatedGapFee[],
  matchedFees: EnrichedFee[],
  maxResults: number,
): string {
  const sections: string[] = [];

  const gapHeaders = ["Fee ID", "Amount", "Currency", "Charge Reference", "Refund Status", "Created"];
  const gapShown = annotatedGapFees.slice(0, maxResults);
  const gapRows: Record<string, string>[] = gapShown.map(g => ({
    "Fee ID": g.id,
    "Amount": String(g.amount),
    "Currency": g.currency.toUpperCase(),
    "Charge Reference": g.chargeRef,
    "Refund Status": g.refundStatus,
    "Created": new Date(g.created * 1000).toISOString().slice(0, 10),
  }));
  const gapLine = gapRows.length > 0 ? formatCSV(gapHeaders, gapRows) : "No gaps detected.";
  sections.push(`## Fee-Charge Gap Analysis (${annotatedGapFees.length} gaps)\n${gapLine}`);

  const matchedHeaders = [
    "Fee ID", "Amount", "Currency", "Matched Charge ID", "Charge Status", "Charge Amount", "Created",
  ];
  const matchedShown = matchedFees.slice(0, maxResults);
  const matchedRows: Record<string, string>[] = matchedShown.map(ef => ({
    "Fee ID": ef.fee.id,
    "Amount": String(ef.fee.amount),
    "Currency": ef.fee.currency.toUpperCase(),
    "Matched Charge ID": ef.matchedCharge?.id ?? "",
    "Charge Status": ef.matchedCharge?.status ?? "",
    "Charge Amount": String(ef.matchedCharge?.amount ?? 0),
    "Created": new Date(ef.fee.created * 1000).toISOString().slice(0, 10),
  }));
  const matchedLine = matchedRows.length > 0 ? formatCSV(matchedHeaders, matchedRows) : "No matched fees.";
  sections.push(`## Matched Fees (${matchedFees.length})\n${matchedLine}`);

  return sections.join("\n\n");
}

function buildFinanceContent(
  dailyBreakdown: DailyBucket[],
  maxResults: number,
): string {
  const headers = ["Date", "Fee Count", "Total Amount", "Refunded", "Net Revenue", "Currency"];
  const shown = dailyBreakdown.slice(0, maxResults);
  if (shown.length === 0) return "## Daily Fee Revenue Breakdown\nNo daily revenue data.";
  const rows: Record<string, string>[] = shown.map(d => ({
    "Date": d.date,
    "Fee Count": String(d.feeCount),
    "Total Amount": String(d.totalAmount),
    "Refunded": String(d.totalRefunded),
    "Net Revenue": String(d.netRevenue),
    "Currency": d.currency.toUpperCase(),
  }));
  return `## Daily Fee Revenue Breakdown\n${formatCSV(headers, rows)}`;
}

async function buildMainContent(
  ctx: ToolContext<StripeClient>,
  mode: string,
  gapFees: EnrichedFee[],
  matchedFees: EnrichedFee[],
  enrichedFees: EnrichedFee[],
  maxResults: number,
): Promise<string> {
  if (mode === "engineering") {
    const refundMap = gapFees.length > 0
      ? await fetchGapFeeRefundMap(ctx, gapFees)
      : new Map<string, FeeRefund[]>();
    const annotatedGapFees = annotateGapFees(gapFees, refundMap);
    return buildEngineeringContent(annotatedGapFees, matchedFees, maxResults);
  }
  const dailyBreakdown = groupByDate(enrichedFees);
  return buildFinanceContent(dailyBreakdown, maxResults);
}

function buildHints(
  summary: ReconciliationSummary,
  hasMore: boolean,
  params: FeeChargeReconciliationParams,
): string[] {
  const hints: string[] = [...STATIC_HINTS];
  if (summary.gapCount > 0) {
    hints.push(
      `${summary.gapCount} fees have no matching charge record in the selected date range — this may indicate cross-window timing differences; try widening the date range`,
    );
  }
  if (summary.gapAmount > summary.totalAmount * 0.05) {
    hints.push(
      `Gap fees represent more than 5% of total fee revenue (${summary.gapAmount} of ${summary.totalAmount}) — escalate for manual reconciliation`,
    );
  }
  if (hasMore) {
    hints.push(
      `More than ${params.limit ?? 100} application fees exist in this window — results are truncated; increase limit or narrow the date range for complete data`,
    );
  }
  if (!params.account_id) {
    hints.push(
      "No account_id filter applied — results span all connected accounts; provide account_id to scope to a specific connected account",
    );
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const feeChargeReconciliationHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as FeeChargeReconciliationParams;
  const mode = params.mode ?? "engineering";

  // Step 1: Fetch c1, c2, c3 in parallel
  const accountPromise = params.account_id
    ? fetchAccount(ctx, params.account_id)
    : Promise.resolve(null);

  const [feesResult, chargesResult, accountResult] = await Promise.allSettled([
    fetchApplicationFees(ctx, params),
    fetchCharges(ctx, params),
    accountPromise,
  ]);

  // c1, c2 CRITICAL: raise on failure
  if (feesResult.status === "rejected") throw feesResult.reason as Error;
  if (chargesResult.status === "rejected") throw chargesResult.reason as Error;

  const feesList = feesResult.value;
  const chargesList = chargesResult.value;
  const accountData = accountResult.status === "fulfilled" ? accountResult.value : null;
  const fees = feesList.data;

  const budget = getTokenBudget("detailed", ctx.env);
  const maxResults = getMaxResults("detailed");

  // Empty case: return no-data output without throwing
  if (fees.length === 0) {
    const noDataMsg = [
      "No ApplicationFee records found for the selected date range and filters.",
      "",
      "Total Fees: 0",
      "Net Revenue: 0",
      "Gap Count: 0",
    ].join("\n");
    const { content: trimmed, pagination } = enforceTokenBudget(noDataMsg, budget, 0, 0, 0);
    return { content: trimmed, hints: [...STATIC_HINTS], pagination };
  }

  // t2: Build chargeMap from c2
  const chargeMap = buildChargeMap(chargesList.data);

  // t3: JOIN fees to chargeMap (left join)
  const enrichedFees: EnrichedFee[] = fees.map(fee => {
    const chargeKey = fee.charge ?? fee.originating_transaction ?? "";
    const matchedCharge = chargeKey ? (chargeMap.get(chargeKey) ?? null) : null;
    return { fee, matchedCharge, isGap: matchedCharge === null };
  });

  // t4: FILTER
  const gapFees = enrichedFees.filter(ef => ef.isGap);
  const matchedFees = enrichedFees.filter(ef => !ef.isGap);

  // t5: AGGREGATE
  const summary = computeSummary(enrichedFees, gapFees, params);

  // t6: ENRICH with account
  const accountLabel = deriveAccountLabel(accountData, params.account_id);
  const summaryWithAccount: SummaryWithAccount = { ...summary, accountLabel };

  // t7/t8: Mode-specific enrichment and output
  const mainContent = await buildMainContent(ctx, mode, gapFees, matchedFees, enrichedFees, maxResults);
  const contextLine = `Showing ${summary.totalFees} application fees from ${params.date_from} to ${params.date_to} — ${summary.gapCount} gaps detected, net revenue: ${summary.netRevenue} ${summary.dominantCurrency.toUpperCase()}`;
  const content = `${contextLine}\n\n${buildSummaryKV(summaryWithAccount, params.date_from, params.date_to)}\n\n${mainContent}`;

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, summary.totalFees, Math.min(summary.totalFees, maxResults), 0,
  );

  const hints = buildHints(summary, feesList.has_more, params);

  return { content: trimmed, hints, pagination };
};

void FeeChargeReconciliationInput;
