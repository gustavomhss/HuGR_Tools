import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { FailedPaymentRecoveryInput } from "./schema.js";
import type {
  FailedPaymentRecoveryParams,
  InvoiceData,
  SubscriptionData,
  PaymentMethodData,
  CreditBalanceData,
  RecoveryAnalysis,
  CreditTransaction,
  RecoveryViability,
  DunningPosition,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/stripe-output.js";
import { noDataError, validateRequiredString} from "../../adapter/stripe-errors.js";

// ─── Raw API response types ───────────────────────────────────────

interface RawInvoice {
  id: string;
  status: string;
  amount_due: number;
  amount_remaining: number;
  currency: string;
  customer: string;
  subscription: string;
  due_date: number | null;
  last_payment_error: { code: string; message: string; type: string; decline_code: string } | null;
  attempt_count: number;
  next_payment_attempt: number | null;
  collection_method: string;
}

interface RawSubscription {
  id: string;
  status: string;
  customer: string;
  default_payment_method: string | null;
  current_period_end: number;
  current_period_start: number;
  cancel_at_period_end: boolean;
  days_until_due: number | null;
  collection_method: string;
  items: {
    data: Array<{
      id: string;
      price: { id: string; unit_amount: number; currency: string; recurring: { interval: string; interval_count: number } };
    }>;
  };
}

interface RawPaymentMethod {
  id: string;
  type: string;
  customer: string;
  livemode: boolean;
  created: number;
  card: {
    brand: string;
    last4: string;
    exp_month: number;
    exp_year: number;
    funding: string;
    checks: { cvc_check: string | null; address_line1_check: string | null; address_postal_code_check: string | null };
  } | null;
  billing_details: {
    name: string | null;
    email: string | null;
    address: { city: string | null; country: string | null; postal_code: string | null };
  };
}

interface RawCreditBalanceSummary {
  object: string;
  balances: Array<{
    available_balance: { monetary: { currency: string; value: number } };
    ledger_balance: { monetary: { currency: string; value: number } };
  }>;
  customer: string;
  livemode: boolean;
}

interface RawCreditTransactionsResponse {
  object: string;
  data: Array<{
    id: string;
    created: number;
    type: string;
    amount: { monetary: { currency: string; value: number } };
    credit_grant: string;
    ending_balance: { monetary: { currency: string; value: number } };
  }>;
  has_more: boolean;
}

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchInvoice(ctx: ToolContext<StripeClient>, invoiceId: string): Promise<RawInvoice> {
  return ctx.provider.get<RawInvoice>(`/v1/invoices/${invoiceId}`, {});
}

async function fetchSubscription(ctx: ToolContext<StripeClient>, subscriptionId: string): Promise<RawSubscription> {
  return ctx.provider.get<RawSubscription>(`/v1/subscriptions/${subscriptionId}`, {});
}

async function fetchPaymentMethod(ctx: ToolContext<StripeClient>, paymentMethodId: string): Promise<RawPaymentMethod> {
  return ctx.provider.get<RawPaymentMethod>(`/v1/payment_methods/${paymentMethodId}`, {});
}

async function fetchCreditBalanceSummary(ctx: ToolContext<StripeClient>, customerId: string): Promise<RawCreditBalanceSummary> {
  return ctx.provider.get<RawCreditBalanceSummary>("/v1/billing/credit_balance_summary", { customer: customerId });
}

async function fetchCreditTransactions(
  ctx: ToolContext<StripeClient>,
  customerId: string,
  limit: number,
): Promise<RawCreditTransactionsResponse> {
  return ctx.provider.get<RawCreditTransactionsResponse>("/v1/billing/credit_balance_transactions", {
    customer: customerId,
    limit: String(limit),
  });
}

// ─── Extract helpers ──────────────────────────────────────────────

function extractInvoice(raw: RawInvoice): InvoiceData {
  return {
    id: raw.id,
    status: raw.status,
    amount_due: raw.amount_due / 100,
    amount_remaining: raw.amount_remaining / 100,
    currency: raw.currency,
    customer: raw.customer,
    subscription: raw.subscription,
    due_date: raw.due_date ? new Date(raw.due_date * 1000).toISOString() : "",
    last_payment_error: raw.last_payment_error ?? null,
    attempt_count: raw.attempt_count,
    next_payment_attempt: raw.next_payment_attempt
      ? new Date(raw.next_payment_attempt * 1000).toISOString()
      : null,
    collection_method: raw.collection_method,
  };
}

function extractSubscription(raw: RawSubscription): SubscriptionData {
  return {
    id: raw.id,
    status: raw.status,
    customer: raw.customer,
    default_payment_method: raw.default_payment_method,
    current_period_end: new Date(raw.current_period_end * 1000).toISOString(),
    current_period_start: new Date(raw.current_period_start * 1000).toISOString(),
    cancel_at_period_end: raw.cancel_at_period_end,
    days_until_due: raw.days_until_due,
    collection_method: raw.collection_method,
    items: raw.items.data.map((item) => ({
      id: item.id,
      price: {
        id: item.price.id,
        unit_amount: item.price.unit_amount / 100,
        currency: item.price.currency,
        recurring: item.price.recurring,
      },
    })),
  };
}

function extractPaymentMethod(raw: RawPaymentMethod): PaymentMethodData {
  return {
    id: raw.id,
    type: raw.type,
    livemode: raw.livemode,
    created: new Date(raw.created * 1000).toISOString(),
    card: raw.type === "card" && raw.card ? raw.card : null,
    billing_details: raw.billing_details,
  };
}

// ─── Compute helpers ──────────────────────────────────────────────

function computeCreditBalance(
  balances: RawCreditBalanceSummary["balances"],
  currency: string,
): CreditBalanceData {
  const match = balances.find(
    (b) => b.available_balance.monetary.currency.toLowerCase() === currency.toLowerCase(),
  );
  if (!match) return { availableCreditDecimal: 0, ledgerCreditDecimal: 0 };
  return {
    availableCreditDecimal: match.available_balance.monetary.value / 100,
    ledgerCreditDecimal: match.ledger_balance.monetary.value / 100,
  };
}

function computeRecoveryAnalysis(invoice: InvoiceData, creditBalance: CreditBalanceData): RecoveryAnalysis {
  const creditSurplus = creditBalance.availableCreditDecimal - invoice.amount_remaining;

  let recoveryViability: RecoveryViability;
  if (creditSurplus >= 0) {
    recoveryViability = "FULL_CREDIT_COVER";
  } else if (creditBalance.availableCreditDecimal > 0) {
    recoveryViability = "PARTIAL_CREDIT_COVER";
  } else {
    recoveryViability = "NO_CREDIT";
  }

  let dunningPosition: DunningPosition;
  if (invoice.attempt_count >= 4) {
    dunningPosition = "FINAL_ATTEMPT";
  } else if (invoice.attempt_count >= 2) {
    dunningPosition = "ADVANCED_DUNNING";
  } else {
    dunningPosition = "EARLY_DUNNING";
  }

  return { recoveryViability, dunningPosition, creditSurplus, nextRetryDate: invoice.next_payment_attempt };
}

function sortCreditTransactions(rawTxns: RawCreditTransactionsResponse["data"]): CreditTransaction[] {
  return [...rawTxns]
    .sort((a, b) => b.created - a.created)
    .map((tx) => ({
      id: tx.id,
      created: new Date(tx.created * 1000).toISOString(),
      type: tx.type,
      amount: tx.amount.monetary.value / 100,
      currency: tx.amount.monetary.currency,
      ending_balance: tx.ending_balance.monetary.value / 100,
    }));
}

// ─── Output builders ──────────────────────────────────────────────

function buildRecoverySummarySection(analysis: RecoveryAnalysis, currency: string): string {
  const lines = [
    "## Recovery Summary",
    `Viability: ${analysis.recoveryViability}`,
    `Dunning Position: ${analysis.dunningPosition}`,
    `Credit Surplus: ${analysis.creditSurplus.toFixed(2)} ${currency.toUpperCase()}`,
    `Next Retry: ${analysis.nextRetryDate ?? "none scheduled"}`,
  ];
  return lines.join("\n");
}

function buildInvoiceTable(invoice: InvoiceData): string {
  const headers = ["Field", "Value"];
  const cur = invoice.currency.toUpperCase();
  const rows: Record<string, string>[] = [
    { "Field": "ID", "Value": invoice.id },
    { "Field": "Status", "Value": invoice.status },
    { "Field": "Amount Due", "Value": `${invoice.amount_due.toFixed(2)} ${cur}` },
    { "Field": "Amount Remaining", "Value": `${invoice.amount_remaining.toFixed(2)} ${cur}` },
    { "Field": "Due Date", "Value": invoice.due_date },
    { "Field": "Attempt Count", "Value": String(invoice.attempt_count) },
    { "Field": "Next Payment Attempt", "Value": invoice.next_payment_attempt ?? "none" },
    { "Field": "Collection Method", "Value": invoice.collection_method },
    { "Field": "Last Error Code", "Value": invoice.last_payment_error?.code ?? "none" },
    { "Field": "Last Error Decline", "Value": invoice.last_payment_error?.decline_code ?? "n/a" },
    { "Field": "Customer", "Value": invoice.customer },
    { "Field": "Subscription", "Value": invoice.subscription },
  ];
  return `## Failed Invoice\n${formatCSV(headers, rows)}`;
}

function buildSubscriptionTable(sub: SubscriptionData | null): string {
  if (!sub) {
    return "## Linked Subscription\nThis invoice is not linked to a subscription (one-off invoice).";
  }
  const headers = ["Field", "Value"];
  const firstItem = sub.items[0];
  const planPrice = firstItem
    ? `${firstItem.price.unit_amount.toFixed(2)} ${firstItem.price.currency.toUpperCase()}/${firstItem.price.recurring.interval}`
    : "n/a";
  const rows: Record<string, string>[] = [
    { "Field": "ID", "Value": sub.id },
    { "Field": "Status", "Value": sub.status },
    { "Field": "Period Start", "Value": sub.current_period_start },
    { "Field": "Period End", "Value": sub.current_period_end },
    { "Field": "Cancel At Period End", "Value": String(sub.cancel_at_period_end) },
    { "Field": "Collection Method", "Value": sub.collection_method },
    { "Field": "Plan Price", "Value": planPrice },
    { "Field": "Default Payment Method", "Value": sub.default_payment_method ?? "none" },
  ];
  return `## Linked Subscription\n${formatCSV(headers, rows)}`;
}

function buildPaymentMethodTable(pm: PaymentMethodData | null): string {
  if (!pm) {
    return "## Payment Method on File\nNo default payment method set on this subscription.";
  }
  const headers = ["Field", "Value"];
  const rows: Record<string, string>[] = [
    { "Field": "ID", "Value": pm.id },
    { "Field": "Type", "Value": pm.type },
    { "Field": "Created", "Value": pm.created },
    { "Field": "Billing Name", "Value": pm.billing_details.name ?? "n/a" },
    { "Field": "Billing Email", "Value": pm.billing_details.email ?? "n/a" },
  ];
  if (pm.card) {
    rows.push(
      { "Field": "Card Brand", "Value": pm.card.brand },
      { "Field": "Card Last 4", "Value": pm.card.last4 },
      { "Field": "Expiry", "Value": `${pm.card.exp_month}/${pm.card.exp_year}` },
      { "Field": "Funding", "Value": pm.card.funding },
      { "Field": "CVC Check", "Value": pm.card.checks.cvc_check ?? "n/a" },
    );
  }
  return `## Payment Method on File\n${formatCSV(headers, rows)}`;
}

function buildCreditBalanceSection(balance: CreditBalanceData, currency: string): string {
  const cur = currency.toUpperCase();
  return [
    "## Credit Balance",
    `Available: ${balance.availableCreditDecimal.toFixed(2)} ${cur}`,
    `Ledger: ${balance.ledgerCreditDecimal.toFixed(2)} ${cur}`,
  ].join("\n");
}

function buildCreditTransactionsTable(txns: CreditTransaction[]): string {
  if (txns.length === 0) {
    return "## Recent Credit Transactions\nNo credit transactions found.";
  }
  const headers = ["Date", "Type", "Amount", "Ending Balance"];
  const rows: Record<string, string>[] = txns.map((tx) => ({
    "Date": tx.created,
    "Type": tx.type,
    "Amount": `${tx.amount.toFixed(2)} ${tx.currency.toUpperCase()}`,
    "Ending Balance": `${tx.ending_balance.toFixed(2)} ${tx.currency.toUpperCase()}`,
  }));
  return `## Recent Credit Transactions\n${formatCSV(headers, rows)}`;
}

function buildHints(
  invoice: InvoiceData,
  subscription: SubscriptionData | null,
  paymentMethod: PaymentMethodData | null,
  creditBalance: CreditBalanceData,
  recoveryAnalysis: RecoveryAnalysis,
  degraded: string[],
): string[] {
  const hints: string[] = [
    "Invoice statuses: draft=not finalized, open=payment pending, paid=successful, void=cancelled, uncollectible=written off.",
    "Subscription statuses: active=healthy, past_due=payment failed but retrying, canceled=terminated, unpaid=dunning exhausted, paused=collection paused.",
    "All monetary amounts shown in decimal currency units (e.g., USD 10.00 = 1000 cents in the Stripe API).",
    "Stripe Smart Retries automatically retries failed invoices on an adaptive schedule; attempt_count reflects total automated retry attempts made.",
    "Credit balance is applied automatically on the next invoice finalization — it does not apply retroactively to already-finalized open invoices without manual action via the Stripe dashboard.",
  ];
  const cur = invoice.currency.toUpperCase();
  if (recoveryAnalysis.recoveryViability === "FULL_CREDIT_COVER") {
    hints.push(
      `Available credit balance (${creditBalance.availableCreditDecimal.toFixed(2)} ${cur}) fully covers the outstanding amount (${invoice.amount_remaining.toFixed(2)} ${cur}). Apply credit to close this invoice without requiring a payment method retry.`,
    );
  }
  if (recoveryAnalysis.recoveryViability === "PARTIAL_CREDIT_COVER") {
    hints.push(
      `Partial credit available (${creditBalance.availableCreditDecimal.toFixed(2)} ${cur}) against outstanding ${invoice.amount_remaining.toFixed(2)} ${cur}. A payment method retry is still required for the remaining shortfall of ${Math.abs(recoveryAnalysis.creditSurplus).toFixed(2)} ${cur}.`,
    );
  }
  if (recoveryAnalysis.dunningPosition === "FINAL_ATTEMPT") {
    hints.push(
      `Invoice has reached ${invoice.attempt_count} payment attempts. Subscription may transition to 'unpaid' or 'canceled' after next failure — escalate to account management immediately.`,
    );
  }
  if (subscription === null) {
    hints.push("This invoice is not linked to a subscription (one-off invoice). Recovery depends solely on payment method retry or credit balance application.");
  }
  if (subscription?.status === "past_due") {
    hints.push("Subscription is currently past_due. Successful payment recovery will restore subscription status to 'active'.");
  }
  if (subscription?.cancel_at_period_end) {
    hints.push(
      `Subscription is scheduled to cancel at period end (${subscription.current_period_end}). Confirm the customer still wants to continue before initiating a payment retry.`,
    );
  }
  if (paymentMethod?.card) {
    const now = new Date();
    const cy = now.getFullYear();
    const cm = now.getMonth() + 1;
    const { exp_year, exp_month } = paymentMethod.card;
    if (exp_year < cy || (exp_year === cy && exp_month < cm)) {
      hints.push(
        `Payment method card ${paymentMethod.card.brand} ending ${paymentMethod.card.last4} appears expired (${exp_month}/${exp_year}). Request updated card details before initiating retry.`,
      );
    }
  }
  if (!paymentMethod) {
    hints.push("No default payment method is set. A payment method must be added before retry can be attempted.");
  }
  if (invoice.last_payment_error?.code === "card_declined") {
    hints.push(
      `Last failure: card_declined (decline_code: ${invoice.last_payment_error.decline_code}). Consult Stripe decline code documentation to determine whether retry is viable or a card update is required.`,
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ──────────────────────────────────────────────────────

export const failedPaymentRecoveryHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown>;
  validateRequiredString(p, "invoice_id");
  const params = rawParams as unknown as FailedPaymentRecoveryParams;

  // Step 1: Fetch invoice (CRITICAL, sequential)
  const rawInvoice = await fetchInvoice(ctx, params.invoice_id);
  const invoice = extractInvoice(rawInvoice);

  // Step 2: Parallel fetch — subscription (CONDITIONAL) + enrichment (ENRICHMENT)
  // Guard: rawInvoice.subscription can be null for one-off invoices
  const subPromise = rawInvoice.subscription
    ? fetchSubscription(ctx, rawInvoice.subscription)
    : Promise.resolve(null);
  const [subResult, summaryResult, txResult] = await Promise.allSettled([
    subPromise,
    fetchCreditBalanceSummary(ctx, rawInvoice.customer),
    fetchCreditTransactions(ctx, rawInvoice.customer, params.credit_transaction_limit),
  ]);

  if (subResult.status === "rejected") {
    throw noDataError("Subscription", rawInvoice.subscription ?? "(no subscription on invoice)");
  }
  const rawSub = subResult.value;
  const subscription: SubscriptionData | null = rawSub ? extractSubscription(rawSub) : null;

  const degraded: string[] = [];
  const creditBalanceList: RawCreditBalanceSummary["balances"] =
    summaryResult.status === "fulfilled" ? summaryResult.value.balances : [];
  if (summaryResult.status === "rejected") degraded.push("CreditBalanceSummary");

  const rawTxData: RawCreditTransactionsResponse["data"] =
    txResult.status === "fulfilled" ? txResult.value.data : [];
  if (txResult.status === "rejected") degraded.push("CreditTransactions");

  // Step 3: Fetch payment method (CRITICAL, conditional on c2 result)
  let paymentMethod: PaymentMethodData | null = null;
  if (rawSub?.default_payment_method) {
    const rawPm = await fetchPaymentMethod(ctx, rawSub.default_payment_method);
    paymentMethod = extractPaymentMethod(rawPm);
  }

  // Step 4: Transform
  const creditBalance = computeCreditBalance(creditBalanceList, invoice.currency);
  const recoveryAnalysis = computeRecoveryAnalysis(invoice, creditBalance);
  const creditTransactions = sortCreditTransactions(rawTxData);

  // Step 5: Build output
  const budget = getTokenBudget("detailed", ctx.env);
  const maxResults = getMaxResults("detailed");
  const shownTxns = creditTransactions.slice(0, maxResults);
  const contextLine =
    `Recovery context for ${params.invoice_id} — ` +
    `${invoice.currency.toUpperCase()} ${invoice.amount_remaining.toFixed(2)} outstanding, ` +
    `viability: ${recoveryAnalysis.recoveryViability}, attempt ${invoice.attempt_count}`;
  const sections = [
    buildRecoverySummarySection(recoveryAnalysis, invoice.currency),
    buildInvoiceTable(invoice),
    buildSubscriptionTable(subscription),
    buildPaymentMethodTable(paymentMethod),
    buildCreditBalanceSection(creditBalance, invoice.currency),
    buildCreditTransactionsTable(shownTxns),
  ];
  const content = `${contextLine}\n\n${sections.join("\n\n")}`;
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, creditTransactions.length, shownTxns.length, 0,
  );

  // Step 6: Hints
  const hints = buildHints(invoice, subscription, paymentMethod, creditBalance, recoveryAnalysis, degraded);

  return { content: trimmed, hints, pagination };
};

void FailedPaymentRecoveryInput;
