import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { TreasuryOutboundFailureAnalysisInput } from "./schema.js";
import type {
  TreasuryOutboundFailureAnalysisParams,
  OutboundPaymentListResponse,
  OutboundPaymentListItem,
  OutboundPaymentDetail,
  FinancialAccount,
  TransactionEntriesListResponse,
  TransactionEntryItem,
  NormalizedPayment,
  FailureCodeSummaryItem,
  NormalizedDetailedPayment,
  BalanceContext,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/stripe-output.js";
import { validateRequiredString, isFeatureNotActivatedError, featureNotActivatedResult } from "../../adapter/stripe-errors.js";

// ─── Utilities ───────────────────────────────────────────────────

function formatCents(cents: number, currency: string): string {
  return `${(cents / 100).toFixed(2)} ${currency.toUpperCase()}`;
}

function formatTs(ts: number | null | undefined): string {
  if (ts == null) return "—";
  return new Date(ts * 1000).toISOString().split("T")[0] ?? "—";
}

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchOutboundPayments(
  ctx: ToolContext<StripeClient>,
  params: TreasuryOutboundFailureAnalysisParams,
): Promise<OutboundPaymentListResponse> {
  const q: Record<string, string> = {
    financial_account: params.financial_account_id,
    status: params.status ?? "returned",
    limit: String(params.limit ?? 25),
  };
  if (params.created_gte != null) q["created[gte]"] = String(params.created_gte);
  if (params.created_lte != null) q["created[lte]"] = String(params.created_lte);
  return ctx.provider.get<OutboundPaymentListResponse>("/v1/treasury/outbound_payments", q);
}

async function fetchFinancialAccount(
  ctx: ToolContext<StripeClient>,
  params: TreasuryOutboundFailureAnalysisParams,
): Promise<FinancialAccount> {
  return ctx.provider.get<FinancialAccount>(
    `/v1/treasury/financial_accounts/${params.financial_account_id}`,
    {},
  );
}

async function fetchOutboundPaymentDetail(
  ctx: ToolContext<StripeClient>,
  id: string | undefined,
): Promise<OutboundPaymentDetail | null> {
  if (!id) return null;
  return ctx.provider.get<OutboundPaymentDetail>(`/v1/treasury/outbound_payments/${id}`, {});
}

async function fetchTransactionEntries(
  ctx: ToolContext<StripeClient>,
  params: TreasuryOutboundFailureAnalysisParams,
): Promise<TransactionEntriesListResponse> {
  const q: Record<string, string> = {
    financial_account: params.financial_account_id,
    limit: String(params.limit ?? 25),
  };
  if (params.created_gte != null) q["created[gte]"] = String(params.created_gte);
  if (params.created_lte != null) q["created[lte]"] = String(params.created_lte);
  return ctx.provider.get<TransactionEntriesListResponse>("/v1/treasury/transaction_entries", q);
}

// ─── Transform helpers ───────────────────────────────────────────

function normalizePayments(data: OutboundPaymentListItem[]): NormalizedPayment[] {
  return [...data]
    .sort((a, b) => b.created - a.created)
    .map((item) => ({
      id: item.id,
      amount_cents: item.amount,
      currency: item.currency,
      status: item.status,
      return_code: item.returned_details?.code ?? "unknown",
      created_ts: item.created,
      returned_at_ts: item.status_transitions?.returned_at ?? null,
      canceled_at_ts: item.status_transitions?.canceled_at ?? null,
      destination_payment_method: item.destination_payment_method,
      transaction: item.transaction,
    }));
}

function computeFailureCodeSummary(payments: NormalizedPayment[]): FailureCodeSummaryItem[] {
  if (payments.length === 0) return [];
  const groups: Record<string, number> = {};
  for (const p of payments) {
    groups[p.return_code] = (groups[p.return_code] ?? 0) + 1;
  }
  const total = payments.length;
  return Object.entries(groups)
    .map(([return_code, count]) => ({
      return_code,
      count,
      percentage: ((count / total) * 100).toFixed(1),
    }))
    .sort((a, b) => b.count - a.count);
}

function extractDetailedPayment(raw: OutboundPaymentDetail | null): NormalizedDetailedPayment | null {
  if (!raw) return null;
  return {
    id: raw.id,
    amount_cents: raw.amount,
    currency: raw.currency,
    status: raw.status,
    return_code: raw.returned_details?.code ?? "unknown",
    return_transaction: raw.returned_details?.transaction ?? null,
    destination_bank_name: raw.destination_payment_method_details?.us_bank_account?.bank_name ?? "unknown",
    destination_last4: raw.destination_payment_method_details?.us_bank_account?.last4 ?? "unknown",
    destination_routing: raw.destination_payment_method_details?.us_bank_account?.routing_number ?? "unknown",
    destination_network: raw.destination_payment_method_details?.us_bank_account?.network ?? "unknown",
    description: raw.description,
    statement_descriptor: raw.statement_descriptor,
    created_ts: raw.created,
    processing_at_ts: raw.status_transitions?.processing_at ?? null,
    posted_at_ts: raw.status_transitions?.posted_at ?? null,
    returned_at_ts: raw.status_transitions?.returned_at ?? null,
    metadata: raw.metadata,
  };
}

function computeBalanceContext(
  account: FinancialAccount,
  entries: TransactionEntryItem[],
): BalanceContext {
  const currency = account.supported_currencies[0] ?? "usd";
  const current_cash_cents = account.balance.cash[currency] ?? 0;
  const current_outbound_pending_cents = account.balance.outbound_pending[currency] ?? 0;
  const outboundEntries = entries.filter((e) => e.flow_type === "outbound_payment");
  const total_outbound_cash_impact_cents = outboundEntries.reduce(
    (sum, e) => sum + e.balance_impact.cash,
    0,
  );
  return {
    currency,
    current_cash_cents,
    current_outbound_pending_cents,
    total_outbound_cash_impact_cents,
    reconstructed_balance_at_batch_start_cents: current_cash_cents - total_outbound_cash_impact_cents,
    financial_account_status: account.status,
    transaction_entries_count: entries.length,
  };
}

// ─── Output helpers ──────────────────────────────────────────────

function formatDetailedPayment(p: NormalizedDetailedPayment): string {
  return [
    `ID: ${p.id}`,
    `Amount: ${(p.amount_cents / 100).toFixed(2)} ${p.currency.toUpperCase()}`,
    `Status: ${p.status}`,
    `Return Code: ${p.return_code}`,
    `Return Transaction: ${p.return_transaction ?? "—"}`,
    `Destination Bank: ${p.destination_bank_name}`,
    `Destination Last 4: ${p.destination_last4}`,
    `Destination Routing: ${p.destination_routing}`,
    `Destination Network: ${p.destination_network}`,
    `Description: ${p.description || "—"}`,
    `Statement Descriptor: ${p.statement_descriptor || "—"}`,
    `Created: ${formatTs(p.created_ts)}`,
    `Processing At: ${formatTs(p.processing_at_ts)}`,
    `Posted At: ${formatTs(p.posted_at_ts)}`,
    `Returned At: ${formatTs(p.returned_at_ts)}`,
  ].join("\n");
}

function formatBalanceContext(b: BalanceContext): string {
  return [
    `Account Status: ${b.financial_account_status}`,
    `Currency: ${b.currency.toUpperCase()}`,
    `Current Cash: ${formatCents(b.current_cash_cents, b.currency)}`,
    `Current Outbound Pending: ${formatCents(b.current_outbound_pending_cents, b.currency)}`,
    `Total Outbound Cash Impact: ${formatCents(b.total_outbound_cash_impact_cents, b.currency)}`,
    `Reconstructed Balance at Batch Start: ${formatCents(b.reconstructed_balance_at_batch_start_cents, b.currency)}`,
    `Transaction Entries Analyzed: ${b.transaction_entries_count}`,
  ].join("\n");
}

function buildOutput(
  contextLine: string,
  shownPayments: NormalizedPayment[],
  failureCodeSummary: FailureCodeSummaryItem[],
  detailedPayment: NormalizedDetailedPayment | null,
  balanceContext: BalanceContext,
): string {
  const parts: string[] = [contextLine, ""];

  parts.push("## Failed OutboundPayment History");
  if (shownPayments.length > 0) {
    const headers = ["Payment ID", "Amount", "Currency", "Status", "Return Code", "Created", "Returned At"];
    const rows: Record<string, string>[] = shownPayments.map((p) => ({
      "Payment ID": p.id,
      "Amount": (p.amount_cents / 100).toFixed(2),
      "Currency": p.currency.toUpperCase(),
      "Status": p.status,
      "Return Code": p.return_code,
      "Created": formatTs(p.created_ts),
      "Returned At": formatTs(p.returned_at_ts),
    }));
    parts.push(formatCSV(headers, rows));
  } else {
    parts.push("No failed OutboundPayments found.");
  }

  parts.push("\n## Failure Code Frequency");
  if (failureCodeSummary.length > 0) {
    const headers = ["Return Code", "Count", "Percentage"];
    const rows: Record<string, string>[] = failureCodeSummary.map((f) => ({
      "Return Code": f.return_code,
      "Count": String(f.count),
      "Percentage": `${f.percentage}%`,
    }));
    parts.push(formatCSV(headers, rows));
  } else {
    parts.push("No failure codes to summarize.");
  }

  parts.push("\n## Detailed Payment Analysis");
  if (detailedPayment !== null) {
    parts.push(formatDetailedPayment(detailedPayment));
  } else {
    parts.push("No detailed payment data available.");
  }

  parts.push("\n## FinancialAccount Balance Context");
  parts.push(formatBalanceContext(balanceContext));

  return parts.join("\n");
}

function buildHints(
  failedPayments: NormalizedPayment[],
  failureCodeSummary: FailureCodeSummaryItem[],
  detailedPayment: NormalizedDetailedPayment | null,
  balanceContext: BalanceContext,
  params: TreasuryOutboundFailureAnalysisParams,
  degraded: string[],
): string[] {
  const hints: string[] = [
    "OutboundPayment status 'returned' means the payment was accepted by the network but returned by the recipient bank. Status 'canceled' means the payment was stopped before posting. Status 'failed' means the payment was rejected at processing.",
    "Common return codes: insufficient_funds (balance below payment amount at send time), account_closed (recipient account is closed), invalid_account_number (recipient account number invalid), no_account (recipient account not found at bank), no_account_holder (account holder does not match).",
    "Treasury amounts are in the smallest currency unit (cents for USD). All amount_cents values must be divided by 100 for human-readable display.",
    "Reconstructed balance at batch start is a DERIVED_DATA estimate computed by reversing outbound_payment transaction_entries from the current balance. It approximates — not equals — the actual balance at the time payments were submitted.",
    "The FinancialAccount balance.cash reflects funds available for immediate use. balance.outbound_pending reflects funds committed to in-flight outbound payments.",
  ];

  if (balanceContext.reconstructed_balance_at_batch_start_cents < 0) {
    const formatted = formatCents(
      balanceContext.reconstructed_balance_at_batch_start_cents,
      balanceContext.currency,
    );
    hints.push(
      `Reconstructed balance at batch start was negative (${formatted}). The FinancialAccount may not have had sufficient funds when the outbound batch was submitted — investigate InboundTransfers that were in-flight at the same time.`,
    );
  }

  const top = failureCodeSummary[0];
  if (top !== undefined && top.return_code === "insufficient_funds") {
    hints.push(
      `Most common failure is insufficient_funds (${top.count} occurrences). Check if multiple outbound payments were submitted concurrently and competed for the same cash balance.`,
    );
  }

  if (failedPayments.length === 0) {
    hints.push(
      `No failed OutboundPayments found for FinancialAccount ${params.financial_account_id} with the specified filters. Try expanding the date range or changing the status filter to 'canceled' or 'failed'.`,
    );
  }

  if (balanceContext.financial_account_status !== "open") {
    hints.push(
      `FinancialAccount status is '${balanceContext.financial_account_status}' (not 'open'). Outbound payments cannot be submitted on a non-open FinancialAccount — this may be the root cause of all failures.`,
    );
  }

  if (detailedPayment !== null && detailedPayment.destination_last4 === "unknown") {
    hints.push(
      "Destination bank details could not be resolved for the detailed payment. The destination_payment_method_details may not be a US bank account type.",
    );
  }

  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const treasuryOutboundFailureAnalysisHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown>;
  validateRequiredString(p, "financial_account_id");
  const params = rawParams as unknown as TreasuryOutboundFailureAnalysisParams;

  // Phase 1: c1 + c3 in parallel (CRITICAL)
  const [r1, r3] = await Promise.allSettled([
    fetchOutboundPayments(ctx, params),
    fetchFinancialAccount(ctx, params),
  ]);

  if (r1.status === "rejected") {
    const activationMsg = isFeatureNotActivatedError(r1.reason);
    if (activationMsg) return featureNotActivatedResult("Treasury Outbound Failure Analysis", activationMsg);
    throw r1.reason;
  }
  if (r3.status === "rejected") {
    const activationMsg = isFeatureNotActivatedError(r3.reason);
    if (activationMsg) return featureNotActivatedResult("Treasury Outbound Failure Analysis", activationMsg);
    throw r3.reason;
  }

  const paymentsList = r1.value;
  const financialAccount = r3.value;

  // Phase 2: c2 + c4 in parallel (ENRICHMENT)
  const targetId = params.outbound_payment_id ?? paymentsList.data[0]?.id;
  const [r2, r4] = await Promise.allSettled([
    fetchOutboundPaymentDetail(ctx, targetId),
    fetchTransactionEntries(ctx, params),
  ]);

  const detailRaw = r2.status === "fulfilled" ? r2.value : null;
  const emptyEntries: TransactionEntriesListResponse = { object: "list", data: [], has_more: false };
  const entriesListRaw = r4.status === "fulfilled" ? r4.value : emptyEntries;
  const degraded: string[] = [];
  if (r4.status === "rejected") degraded.push("TransactionEntries");

  // t1: normalize + sort
  const failedPayments = normalizePayments(paymentsList.data);
  // t2: aggregate failure codes
  const failureCodeSummary = computeFailureCodeSummary(failedPayments);
  // t3: extract detailed payment
  const detailedPayment = extractDetailedPayment(detailRaw);
  // t4: compute balance context
  const balanceContext = computeBalanceContext(financialAccount, entriesListRaw.data);

  // Format output
  const budget = getTokenBudget("detailed", ctx.env);
  const maxResults = getMaxResults("detailed");
  const total = failedPayments.length;
  const shownPayments = failedPayments.slice(0, Math.min(20, maxResults));
  const contextLine = `Showing ${total} failed OutboundPayments for FinancialAccount ${params.financial_account_id}`;
  const content = buildOutput(contextLine, shownPayments, failureCodeSummary, detailedPayment, balanceContext);

  const { content: trimmed, pagination } = enforceTokenBudget(
    content,
    budget,
    total,
    shownPayments.length,
    0,
  );

  const hints = buildHints(failedPayments, failureCodeSummary, detailedPayment, balanceContext, params, degraded);

  return { content: trimmed, hints, pagination };
};

void TreasuryOutboundFailureAnalysisInput;
