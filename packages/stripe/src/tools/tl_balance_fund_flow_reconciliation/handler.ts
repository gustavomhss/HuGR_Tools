import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { BalanceFundFlowReconciliationInput } from "./schema.js";
import type {
  BalanceFundFlowReconciliationParams,
  BalanceResponse,
  BalanceTxn,
  Transfer,
  Payout,
  BalanceSnapshotEntry,
  FundFlowItem,
  ReconciliationSummary,
  TypeBreakdownEntry,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/stripe-output.js";
import { noDataError } from "../../adapter/stripe-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchBalance(ctx: ToolContext<StripeClient>): Promise<BalanceResponse> {
  return ctx.provider.get<BalanceResponse>("/v1/balance", {});
}

async function fetchBalanceTransactions(
  ctx: ToolContext<StripeClient>,
  params: BalanceFundFlowReconciliationParams,
): Promise<{ data: BalanceTxn[]; has_more: boolean }> {
  const qp: Record<string, string> = {
    "created[gte]": String(params.date_from),
    "created[lte]": String(params.date_to),
    limit: String(params.limit ?? 100),
  };
  if (params.currency) qp["currency"] = params.currency;
  return ctx.provider.get<{ data: BalanceTxn[]; has_more: boolean }>("/v1/balance_transactions", qp);
}

async function fetchTransfers(
  ctx: ToolContext<StripeClient>,
  params: BalanceFundFlowReconciliationParams,
): Promise<{ data: Transfer[]; has_more: boolean }> {
  const qp: Record<string, string> = {
    "created[gte]": String(params.date_from),
    "created[lte]": String(params.date_to),
    limit: String(params.limit ?? 100),
  };
  return ctx.provider.get<{ data: Transfer[]; has_more: boolean }>("/v1/transfers", qp);
}

async function fetchPayouts(
  ctx: ToolContext<StripeClient>,
  params: BalanceFundFlowReconciliationParams,
): Promise<{ data: Payout[]; has_more: boolean }> {
  const qp: Record<string, string> = {
    "created[gte]": String(params.date_from),
    "created[lte]": String(params.date_to),
    limit: String(params.limit ?? 100),
  };
  return ctx.provider.get<{ data: Payout[]; has_more: boolean }>("/v1/payouts", qp);
}

// ─── Extract / Transform helpers ─────────────────────────────────

function extractBalanceSnapshot(response: BalanceResponse | null): BalanceSnapshotEntry[] {
  if (!response) return [];
  const pendingMap = new Map<string, number>();
  for (const p of response.pending) pendingMap.set(p.currency, p.amount);
  return response.available.map((a) => ({
    currency: a.currency,
    available_amount: a.amount,
    pending_amount: pendingMap.get(a.currency) ?? 0,
  }));
}

function buildFundFlowTimeline(
  txns: BalanceTxn[],
  transfers: Transfer[],
  payouts: Payout[],
): FundFlowItem[] {
  const txnItems: FundFlowItem[] = txns.map((t) => ({
    id: t.id,
    created: t.created,
    source_type: "balance_txn" as const,
    amount: t.amount,
    currency: t.currency,
    type: t.type,
    net: t.net,
    fee: t.fee,
    status: t.status,
    source: t.source,
  }));
  const transferItems: FundFlowItem[] = transfers.map((t) => ({
    id: t.id,
    created: t.created,
    source_type: "transfer" as const,
    amount: t.amount,
    currency: t.currency,
    type: "transfer",
    net: null,
    fee: null,
    status: "—",
    source: t.destination,
  }));
  const payoutItems: FundFlowItem[] = payouts.map((p) => ({
    id: p.id,
    created: p.created,
    source_type: "payout" as const,
    amount: p.amount,
    currency: p.currency,
    type: p.type,
    net: null,
    fee: null,
    status: p.status,
    source: p.destination,
  }));
  return [...txnItems, ...transferItems, ...payoutItems].sort((a, b) => a.created - b.created);
}

function computeReconciliationSummaries(
  txns: BalanceTxn[],
  transfers: Transfer[],
  payouts: Payout[],
): ReconciliationSummary[] {
  const currencies = new Set([
    ...txns.map((t) => t.currency),
    ...transfers.map((t) => t.currency),
    ...payouts.map((p) => p.currency),
  ]);
  return Array.from(currencies).map((currency) => {
    const cTxns = txns.filter((t) => t.currency === currency);
    const cTransfers = transfers.filter((t) => t.currency === currency);
    const cPayouts = payouts.filter((p) => p.currency === currency);
    const total_balance_movement = cTxns.reduce((s, t) => s + t.amount, 0);
    const total_net_balance_movement = cTxns.reduce((s, t) => s + t.net, 0);
    const total_transferred = cTransfers.reduce((s, t) => s + t.amount, 0);
    const total_paid_out = cPayouts.reduce((s, p) => s + p.amount, 0);
    const total_fees = cTxns.reduce((s, t) => s + t.fee, 0);
    const net_position = total_net_balance_movement - total_transferred - total_paid_out;
    return {
      currency,
      total_balance_movement,
      total_net_balance_movement,
      total_transferred,
      total_paid_out,
      total_fees,
      net_position,
      discrepancy_detected: Math.abs(net_position) > 0,
    };
  });
}

function computeTypeBreakdown(txns: BalanceTxn[]): TypeBreakdownEntry[] {
  const typeMap = new Map<string, { count: number; total_amount: number; total_net: number; total_fees: number }>();
  for (const txn of txns) {
    const e = typeMap.get(txn.type) ?? { count: 0, total_amount: 0, total_net: 0, total_fees: 0 };
    typeMap.set(txn.type, {
      count: e.count + 1,
      total_amount: e.total_amount + txn.amount,
      total_net: e.total_net + txn.net,
      total_fees: e.total_fees + txn.fee,
    });
  }
  return Array.from(typeMap.entries())
    .map(([type, stats]) => ({ type, ...stats }))
    .sort((a, b) => Math.abs(b.total_amount) - Math.abs(a.total_amount));
}

// ─── Format helpers ───────────────────────────────────────────────

function formatDate(unixTs: number): string {
  return new Date(unixTs * 1000).toISOString().split("T")[0] ?? String(unixTs);
}

function formatSnapshotSection(snapshot: BalanceSnapshotEntry[], unavailable: boolean): string {
  if (unavailable) return "(unavailable — balance snapshot could not be retrieved)";
  if (snapshot.length === 0) return "(no balance data)";
  return snapshot
    .map((e) => `${e.currency.toUpperCase()}: Available ${e.available_amount} | Pending ${e.pending_amount}`)
    .join("\n");
}

function formatReconciliationSection(summaries: ReconciliationSummary[]): string {
  if (summaries.length === 0) return "(no transactions in window — nothing to reconcile)";
  return summaries
    .map((s) =>
      [
        `### ${s.currency.toUpperCase()}`,
        `Total Balance Movement: ${s.total_balance_movement}`,
        `Total Net Balance Movement: ${s.total_net_balance_movement}`,
        `Total Transferred: ${s.total_transferred}`,
        `Total Paid Out: ${s.total_paid_out}`,
        `Total Fees: ${s.total_fees}`,
        `Net Position: ${s.net_position}`,
        `Discrepancy Detected: ${s.discrepancy_detected ? "YES" : "no"}`,
      ].join("\n"),
    )
    .join("\n\n");
}

function buildOutput(
  params: BalanceFundFlowReconciliationParams,
  balanceSnapshot: BalanceSnapshotEntry[],
  snapshotUnavailable: boolean,
  fundFlowTimeline: FundFlowItem[],
  typeBreakdown: TypeBreakdownEntry[],
  reconciliationSummaries: ReconciliationSummary[],
  txnCount: number,
  transferCount: number,
  payoutCount: number,
  maxResults: number,
): { content: string; total: number; shown: number } {
  const total = fundFlowTimeline.length;
  const shownTimeline = fundFlowTimeline.slice(0, maxResults);
  const contextLine = `Reconciliation window: ${params.date_from} to ${params.date_to} | ${txnCount} balance transactions, ${transferCount} transfers, ${payoutCount} payouts`;
  const timelineHeaders = ["Date", "Type", "Source", "Amount", "Currency", "Net", "Fee", "Status"];
  const timelineRows: Record<string, string>[] = shownTimeline.map((item) => ({
    "Date": formatDate(item.created),
    "Type": item.type,
    "Source": item.source,
    "Amount": String(item.amount),
    "Currency": item.currency,
    "Net": item.net !== null ? String(item.net) : "—",
    "Fee": item.fee !== null ? String(item.fee) : "—",
    "Status": item.status,
  }));
  const typeHeaders = ["Type", "Count", "Total Amount", "Total Net", "Total Fees"];
  const typeRows: Record<string, string>[] = typeBreakdown.map((e) => ({
    "Type": e.type,
    "Count": String(e.count),
    "Total Amount": String(e.total_amount),
    "Total Net": String(e.total_net),
    "Total Fees": String(e.total_fees),
  }));
  const timelineCsv = shownTimeline.length > 0
    ? formatCSV(timelineHeaders, timelineRows)
    : "(no transactions in window)";
  const typeCsv = typeBreakdown.length > 0
    ? formatCSV(typeHeaders, typeRows)
    : "(no balance transactions)";
  const content = [
    contextLine, "",
    "## Current Balance Snapshot",
    formatSnapshotSection(balanceSnapshot, snapshotUnavailable), "",
    `## Fund Flow Timeline (${shownTimeline.length} of ${total})`,
    timelineCsv, "",
    "## Balance Transaction Type Breakdown",
    typeCsv, "",
    "## Reconciliation Summary",
    formatReconciliationSection(reconciliationSummaries),
  ].join("\n");
  return { content, total, shown: shownTimeline.length };
}

function buildHints(
  reconciliationSummaries: ReconciliationSummary[],
  hasMoreTransactions: boolean,
  hasMoreTransfers: boolean,
  hasMorePayouts: boolean,
  snapshotUnavailable: boolean,
  payoutCount: number,
): string[] {
  const hints: string[] = [
    "All amounts are in the smallest currency unit (cents for USD). Divide by 100 to convert to major currency units.",
    "Balance transaction types include: charge, refund, transfer, payout, adjustment, stripe_fee, and others — each type affects the balance differently.",
    "Payout status values: paid (settled to bank), pending (not yet initiated), in_transit (on the way to bank), canceled, failed.",
    "Results may be truncated if has_more is true — narrow the date window or set a smaller limit to retrieve a complete dataset.",
  ];
  for (const summary of reconciliationSummaries) {
    if (summary.discrepancy_detected) {
      hints.push(
        `Net balance discrepancy detected: ${summary.net_position} ${summary.currency}. Review transfer and payout timing — settlement delays may cause apparent gaps at period boundaries.`,
      );
    }
  }
  if (hasMoreTransactions || hasMoreTransfers || hasMorePayouts) {
    hints.push(
      "One or more result sets are truncated (has_more = true). Narrow the date_from/date_to window to retrieve the full dataset for an accurate reconciliation.",
    );
  }
  if (snapshotUnavailable) {
    hints.push(
      "Current balance snapshot could not be retrieved. Reconciliation math is still complete — the snapshot is context only and does not affect calculations.",
    );
  }
  if (payoutCount === 0 && reconciliationSummaries.every((s) => s.total_paid_out === 0)) {
    hints.push(
      "No payouts found in this window. Verify the date range or check if automatic payouts are enabled for this account.",
    );
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const balanceFundFlowReconciliationHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as BalanceFundFlowReconciliationParams;

  // Step 1: Fetch all data concurrently (c1 ENRICHMENT, c2/c3/c4 CRITICAL)
  const [r1, r2, r3, r4] = await Promise.allSettled([
    fetchBalance(ctx),
    fetchBalanceTransactions(ctx, params),
    fetchTransfers(ctx, params),
    fetchPayouts(ctx, params),
  ]);

  const snapshotUnavailable = r1.status === "rejected";
  const balanceResponse = r1.status === "fulfilled" ? r1.value : null;

  if (r2.status === "rejected") throw r2.reason as Error;
  if (r3.status === "rejected") throw r3.reason as Error;
  if (r4.status === "rejected") throw r4.reason as Error;

  const txnList = r2.value;
  const transferList = r3.value;
  const payoutList = r4.value;

  // Step 2: Transform (t1–t7)
  const rawTxns = txnList.data;
  const rawTransfers = transferList.data;
  const rawPayouts = payoutList.data;
  const hasMoreTransactions = txnList.has_more;
  const hasMoreTransfers = transferList.has_more;
  const hasMorePayouts = payoutList.has_more;

  const txns = params.currency ? rawTxns.filter((t) => t.currency === params.currency) : rawTxns;
  const transfers = params.currency ? rawTransfers.filter((t) => t.currency === params.currency) : rawTransfers;
  const payouts = params.currency ? rawPayouts.filter((p) => p.currency === params.currency) : rawPayouts;

  const balanceSnapshot = extractBalanceSnapshot(balanceResponse);
  const fundFlowTimeline = buildFundFlowTimeline(txns, transfers, payouts);
  const reconciliationSummaries = computeReconciliationSummaries(txns, transfers, payouts);
  const typeBreakdown = computeTypeBreakdown(txns);

  if (fundFlowTimeline.length === 0 && balanceSnapshot.length === 0 && snapshotUnavailable) {
    throw noDataError("Balance", "reconciliation window");
  }

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const { content, total, shown } = buildOutput(
    params, balanceSnapshot, snapshotUnavailable,
    fundFlowTimeline, typeBreakdown, reconciliationSummaries,
    txns.length, transfers.length, payouts.length, maxResults,
  );
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shown, 0);

  // Step 4: Hints
  const hints = buildHints(
    reconciliationSummaries, hasMoreTransactions, hasMoreTransfers, hasMorePayouts,
    snapshotUnavailable, payouts.length,
  );

  return { content: trimmed, hints, pagination };
};

void BalanceFundFlowReconciliationInput;
