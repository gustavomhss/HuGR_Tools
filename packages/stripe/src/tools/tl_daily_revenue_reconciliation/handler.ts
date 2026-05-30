import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { DailyRevenueReconciliationInput } from "./schema.js";
import type {
  DailyRevenueReconciliationParams,
  StripeListResponse,
  StripeCharge,
  StripeRefund,
  StripePaymentAttemptRecord,
  ChargeItem,
  RefundItem,
  PaymentAttemptItem,
  NetRevenueEntry,
  GapRecord,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults, livemodeMixWarning } from "../../adapter/stripe-output.js";
import { validateRequiredString, noDataError, ToolExecutionError } from "../../adapter/stripe-errors.js";

// ─── Date / format helpers ────────────────────────────────────────

function toStartOfDay(dateStr: string): number {
  return Math.floor(new Date(`${dateStr}T00:00:00Z`).getTime() / 1000);
}

function toEndOfDay(dateStr: string): number {
  return Math.floor(new Date(`${dateStr}T23:59:59Z`).getTime() / 1000);
}

function formatAmount(cents: number): string {
  return (cents / 100).toFixed(2);
}

function formatCreated(unix: number): string {
  return new Date(unix * 1000).toISOString().slice(0, 19).replace("T", " ");
}

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchCharges(
  ctx: ToolContext<StripeClient>,
  params: DailyRevenueReconciliationParams,
): Promise<StripeListResponse<StripeCharge>> {
  const q: Record<string, string> = {
    "created[gte]": String(toStartOfDay(params.date)),
    "created[lte]": String(toEndOfDay(params.date)),
    "limit": String(params.limit ?? 100),
  };
  if (params.currency) q["currency"] = params.currency;
  if (params.starting_after) q["starting_after"] = params.starting_after;
  if (params.ending_before) q["ending_before"] = params.ending_before;
  return ctx.provider.get<StripeListResponse<StripeCharge>>("/v1/charges", q);
}

async function fetchRefunds(
  ctx: ToolContext<StripeClient>,
  params: DailyRevenueReconciliationParams,
): Promise<StripeListResponse<StripeRefund>> {
  const q: Record<string, string> = {
    "created[gte]": String(toStartOfDay(params.date)),
    "created[lte]": String(toEndOfDay(params.date)),
    "limit": String(params.limit ?? 100),
  };
  return ctx.provider.get<StripeListResponse<StripeRefund>>("/v1/refunds", q);
}

async function fetchPaymentRecords(
  ctx: ToolContext<StripeClient>,
  params: DailyRevenueReconciliationParams,
): Promise<StripeListResponse<StripePaymentAttemptRecord>> {
  const q: Record<string, string> = {
    "created[gte]": String(toStartOfDay(params.date)),
    "created[lte]": String(toEndOfDay(params.date)),
    "limit": String(params.limit ?? 100),
  };
  return ctx.provider.get<StripeListResponse<StripePaymentAttemptRecord>>("/v1/payment_attempt_records", q);
}

// ─── Transform helpers ────────────────────────────────────────────

function filterSucceededCharges(data: StripeCharge[]): ChargeItem[] {
  return data
    .filter(c => c.status === "succeeded")
    .map(c => ({
      id: c.id,
      amount: c.amount_captured ?? c.amount,
      currency: c.currency.toLowerCase(),
      payment_intent: c.payment_intent,
    }));
}

function filterSucceededRefunds(data: StripeRefund[]): RefundItem[] {
  return data
    .filter(r => r.status === "succeeded")
    .map(r => ({
      id: r.id,
      amount: r.amount,
      currency: r.currency.toLowerCase(),
    }));
}

function extractPaymentAttempts(data: StripePaymentAttemptRecord[]): PaymentAttemptItem[] {
  return data.map(r => ({
    id: r.id,
    amount: r.amount_requested ?? 0,
    currency: (r.currency ?? "unknown").toLowerCase(),
    payment_record_id: r.payment_record ?? null,
    outcome_type: r.outcome?.type ?? "unknown",
    created: r.created,
  }));
}

function aggregateChargesByCurrency(
  charges: ChargeItem[],
): Map<string, { charge_count: number; gross_amount: number }> {
  const map = new Map<string, { charge_count: number; gross_amount: number }>();
  for (const c of charges) {
    const prev = map.get(c.currency) ?? { charge_count: 0, gross_amount: 0 };
    map.set(c.currency, { charge_count: prev.charge_count + 1, gross_amount: prev.gross_amount + c.amount });
  }
  return map;
}

function aggregateRefundsByCurrency(
  refunds: RefundItem[],
): Map<string, { refund_count: number; total_refunded: number }> {
  const map = new Map<string, { refund_count: number; total_refunded: number }>();
  for (const r of refunds) {
    const prev = map.get(r.currency) ?? { refund_count: 0, total_refunded: 0 };
    map.set(r.currency, { refund_count: prev.refund_count + 1, total_refunded: prev.total_refunded + r.amount });
  }
  return map;
}

function computeNetRevenue(
  chargeMap: Map<string, { charge_count: number; gross_amount: number }>,
  refundMap: Map<string, { refund_count: number; total_refunded: number }>,
): NetRevenueEntry[] {
  const currencies = new Set([...chargeMap.keys(), ...refundMap.keys()]);
  return Array.from(currencies).map(currency => {
    const c = chargeMap.get(currency) ?? { charge_count: 0, gross_amount: 0 };
    const r = refundMap.get(currency) ?? { refund_count: 0, total_refunded: 0 };
    return {
      currency,
      gross_amount: c.gross_amount,
      total_refunded: r.total_refunded,
      net_revenue: c.gross_amount - r.total_refunded,
      charge_count: c.charge_count,
      refund_count: r.refund_count,
    };
  });
}

function computeGapRecords(attempts: PaymentAttemptItem[], piSet: Set<string>): GapRecord[] {
  return attempts
    .filter(r => r.payment_record_id === null || !piSet.has(r.payment_record_id))
    .map(r => ({
      id: r.id,
      amount: r.amount,
      currency: r.currency,
      outcome_type: r.outcome_type,
      created: r.created,
    }));
}

// ─── Output helpers ───────────────────────────────────────────────

function buildContextLine(
  date: string,
  chargeCount: number,
  refundCount: number,
  gapCount: number,
  currencyCount: number,
): string {
  if (chargeCount === 0 && refundCount === 0) {
    return `No Charge data for ${date}: 0 charges, 0 refunds, 0 off-Stripe records across 0 currencies`;
  }
  return `Reconciliation for ${date}: ${chargeCount} charges, ${refundCount} refunds, ${gapCount} off-Stripe records across ${currencyCount} currencies`;
}

function buildContent(
  contextLine: string,
  revenueEntries: NetRevenueEntry[],
  gapRecords: GapRecord[],
): string {
  const revenueHeaders = ["Currency", "Gross Charges", "Total Refunds", "Net Revenue", "Charge Count", "Refund Count"];
  const revenueRows: Record<string, string>[] = revenueEntries.map(e => ({
    "Currency": e.currency.toUpperCase(),
    "Gross Charges": formatAmount(e.gross_amount),
    "Total Refunds": formatAmount(e.total_refunded),
    "Net Revenue": formatAmount(e.net_revenue),
    "Charge Count": String(e.charge_count),
    "Refund Count": String(e.refund_count),
  }));
  const gapHeaders = ["Record ID", "Amount", "Currency", "Outcome", "Created"];
  const gapRows: Record<string, string>[] = gapRecords.map(g => ({
    "Record ID": g.id,
    "Amount": formatAmount(g.amount),
    "Currency": g.currency.toUpperCase(),
    "Outcome": g.outcome_type,
    "Created": formatCreated(g.created),
  }));
  return [
    contextLine,
    "",
    "## Daily Revenue Summary",
    formatCSV(revenueHeaders, revenueRows),
    "",
    "## Off-Stripe Payment Records",
    formatCSV(gapHeaders, gapRows),
  ].join("\n");
}

function buildHints(
  gapCount: number,
  currencyCount: number,
  chargesHasMore: boolean,
  refundsHasMore: boolean,
  netRevenue: NetRevenueEntry[],
  paymentDegraded: boolean,
  lastChargeId?: string,
): string[] {
  const hints: string[] = [
    "Stripe amounts are in the smallest currency unit (e.g., cents for USD). Divide by 100 for display.",
    "Only charges with status 'succeeded' are counted toward gross revenue. Uncaptured, pending, and failed charges are excluded.",
    "Only refunds with status 'succeeded' are deducted. Pending refunds are excluded from the net computation.",
    "Off-Stripe payment records come from /v1/payment_attempt_records and represent volume processed by third-party PSPs reported to Stripe.",
    "If has_more is true on any API response, results are truncated to 'limit' records. Increase limit or implement pagination for complete daily coverage on high-volume days.",
  ];
  if (gapCount > 0) {
    hints.push(`${gapCount} off-Stripe payment attempt records found with no matching Stripe charge. Use tl_payment_record_inspector to drill into specific gap record IDs.`);
  }
  if (chargesHasMore || refundsHasMore) {
    const cursorHint = chargesHasMore && lastChargeId ? ` Pass starting_after=${lastChargeId} to fetch the next page of charges.` : " Consider reducing the date range or implementing cursor-based pagination with starting_after.";
    hints.push(`API response was truncated (has_more: true). Results may be incomplete.${cursorHint}`);
  }
  if (netRevenue.some(e => e.net_revenue < 0)) {
    hints.push("Net revenue is negative for one or more currencies, indicating refunds exceeded charges for the period. Verify the date range and check for bulk refund events.");
  }
  if (currencyCount > 1) {
    hints.push(`${currencyCount} currencies detected. Net revenue figures are per-currency and must not be summed without FX rate conversion.`);
  }
  if (paymentDegraded) {
    hints.push("Partial data: PaymentRecord API(s) unavailable. Off-Stripe payment records could not be retrieved.");
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const dailyRevenueReconciliationHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown>;
  validateRequiredString(p, "date");
  const params = rawParams as unknown as DailyRevenueReconciliationParams;
  const includePaymentRecords = params.include_payment_records ?? true;

  // Step 1: Fetch (Tier C — 3 parallel calls)
  const emptyList: StripeListResponse<StripePaymentAttemptRecord> = { object: "list", data: [], has_more: false };
  const [chargesR, refundsR, paymentR] = await Promise.allSettled([
    fetchCharges(ctx, params),
    fetchRefunds(ctx, params),
    includePaymentRecords ? fetchPaymentRecords(ctx, params) : Promise.resolve(emptyList),
  ]);

  if (chargesR.status === "rejected") throw chargesR.reason as Error;
  if (refundsR.status === "rejected") throw refundsR.reason as Error;

  const chargesResp = chargesR.value;
  const refundsResp = refundsR.value;
  if (!chargesResp?.data) {
    throw noDataError("Charge", "daily reconciliation — Stripe returned no data array");
  }
  if (!refundsResp?.data) {
    throw new ToolExecutionError(
      "no_data",
      "Stripe returned no refund data for the requested period.",
      "Verify the date range and that the account has refund records.",
    );
  }
  const paymentDegraded = paymentR.status === "rejected";
  const paymentResp = paymentR.status === "fulfilled" ? paymentR.value : emptyList;
  const lastChargeId = chargesResp.data[chargesResp.data.length - 1]?.id ?? "";

  // Step 2: Transform (t1–t8)
  const charges = filterSucceededCharges(chargesResp.data);
  const refunds = filterSucceededRefunds(refundsResp.data);
  const attempts = extractPaymentAttempts(paymentResp.data ?? []);
  const chargeMap = aggregateChargesByCurrency(charges);
  const refundMap = aggregateRefundsByCurrency(refunds);
  const netRevenue = computeNetRevenue(chargeMap, refundMap);
  const sorted = [...netRevenue].sort((a, b) => a.currency.localeCompare(b.currency));
  const piSet = new Set(charges.map(c => c.payment_intent).filter((x): x is string => x !== null));
  const gaps = computeGapRecords(attempts, piSet);

  // Step 3: Format output
  const budget = getTokenBudget("detailed", ctx.env);
  const maxR = getMaxResults("detailed");
  const shownRevenue = sorted.slice(0, maxR);
  const shownGaps = gaps.slice(0, maxR);
  const contextLine = buildContextLine(params.date, charges.length, refunds.length, gaps.length, sorted.length);
  const content = buildContent(contextLine, shownRevenue, shownGaps);
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, sorted.length + gaps.length, shownRevenue.length + shownGaps.length, 0,
  );

  // Step 4: Hints
  const baseHints = buildHints(gaps.length, sorted.length, chargesResp.has_more, refundsResp.has_more, netRevenue, paymentDegraded, lastChargeId);
  const livemodeWarn = livemodeMixWarning(chargesResp.data as unknown[]);
  const hints = livemodeWarn ? [...baseHints, livemodeWarn] : baseHints;

  return { content: trimmed, hints, pagination };
};

void DailyRevenueReconciliationInput;
