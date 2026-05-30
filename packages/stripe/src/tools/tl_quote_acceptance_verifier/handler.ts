import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { QuoteAcceptanceVerifierInput } from "./schema.js";
import type { QuoteAcceptanceVerifierParams } from "./types.js";
import type {
  QuoteResponse,
  LineItemsResponse,
  CustomerResponse,
  SubscriptionResponse,
  QuoteSummary,
  LineItem,
  CustomerInfo,
  SubscriptionInfo,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/stripe-output.js";
import { noDataError, validateRequiredString} from "../../adapter/stripe-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchQuote(ctx: ToolContext<StripeClient>, quoteId: string): Promise<QuoteResponse> {
  return ctx.provider.get<QuoteResponse>(`/v1/quotes/${quoteId}`, {});
}

async function fetchLineItems(ctx: ToolContext<StripeClient>, quoteId: string): Promise<LineItemsResponse> {
  return ctx.provider.get<LineItemsResponse>(`/v1/quotes/${quoteId}/line_items`, {});
}

async function fetchCustomer(ctx: ToolContext<StripeClient>, customerId: string): Promise<CustomerResponse> {
  return ctx.provider.get<CustomerResponse>(`/v1/customers/${customerId}`, {});
}

async function fetchSubscription(ctx: ToolContext<StripeClient>, subscriptionId: string): Promise<SubscriptionResponse> {
  return ctx.provider.get<SubscriptionResponse>(`/v1/subscriptions/${subscriptionId}`, {});
}

// ─── Format helpers ──────────────────────────────────────────────

function formatAmount(amountCents: number, currency: string): string {
  return `${(amountCents / 100).toFixed(2)} ${currency.toUpperCase()}`;
}

// ─── Extract / derive helpers ────────────────────────────────────

function extractQuoteSummary(q: QuoteResponse): QuoteSummary {
  return {
    id: q.id,
    status: q.status,
    customer: q.customer,
    subscription: q.subscription,
    amount_total: q.amount_total,
    currency: q.currency,
    expires_at: q.expires_at,
    collection_method: q.collection_method,
    automatic_tax_enabled: q.automatic_tax.enabled,
    discount_coupon_id: q.discount?.coupon?.id ?? null,
  };
}

function extractLineItems(resp: LineItemsResponse): LineItem[] {
  return resp.data.map((item) => ({
    id: item.id,
    description: item.description ?? "N/A",
    price_id: item.price.id,
    unit_amount: item.price.unit_amount ?? 0,
    currency: item.price.currency,
    quantity: item.quantity ?? 1,
    amount_total: item.amount_total,
    billing_interval:
      item.price.recurring !== null
        ? `${String(item.price.recurring.interval_count)} ${item.price.recurring.interval}`
        : "one-time",
  }));
}

function extractCustomerInfo(c: CustomerResponse | null): CustomerInfo | null {
  if (!c) return null;
  return {
    id: c.id,
    name: c.name ?? "N/A",
    email: c.email ?? "N/A",
    delinquent: c.delinquent,
    default_payment_method: c.invoice_settings.default_payment_method,
    default_source: c.default_source,
    payment_method_valid:
      c.invoice_settings.default_payment_method !== null || c.default_source !== null,
    balance: c.balance,
  };
}

function extractSubscriptionInfo(s: SubscriptionResponse | null): SubscriptionInfo | null {
  if (!s) return null;
  return {
    id: s.id,
    status: s.status,
    current_period_start: new Date(s.current_period_start * 1000).toISOString(),
    current_period_end: new Date(s.current_period_end * 1000).toISOString(),
    default_payment_method: s.default_payment_method,
    item_count: s.items.data.length,
  };
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeAcceptanceGate(
  qs: QuoteSummary,
  ci: CustomerInfo | null,
  si: SubscriptionInfo | null,
): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const paymentValid = ci?.payment_method_valid ?? false;

  if (qs.status === "accepted") {
    if (si !== null && si.status === "active") return "ACCEPTED_CONFIRMED";
    return "ACCEPTED_SUBSCRIPTION_ISSUE";
  }
  if (qs.status === "open") {
    if (paymentValid && qs.expires_at > nowSec) return "READY_TO_ACCEPT";
    if (!paymentValid) return "BLOCKED_NO_PAYMENT_METHOD";
    return "BLOCKED_EXPIRED";
  }
  if (qs.status === "draft") return "BLOCKED_NOT_FINALIZED";
  if (qs.status === "canceled") return "CANCELED";
  return "UNKNOWN";
}

// ─── Section builders ────────────────────────────────────────────

function buildGateSection(gate: string, qs: QuoteSummary): string {
  return [
    "## Acceptance Gate",
    `Gate: ${gate}`,
    `Amount Total: ${formatAmount(qs.amount_total, qs.currency)}`,
    `Collection Method: ${qs.collection_method}`,
    `Automatic Tax: ${qs.automatic_tax_enabled ? "enabled" : "disabled"}`,
  ].join("\n");
}

function buildQuoteSection(qs: QuoteSummary): string {
  return [
    "## Quote Details",
    `ID: ${qs.id}`,
    `Status: ${qs.status}`,
    `Customer: ${qs.customer}`,
    `Subscription: ${qs.subscription ?? "none"}`,
    `Expires At: ${new Date(qs.expires_at * 1000).toISOString()}`,
    `Discount Coupon: ${qs.discount_coupon_id ?? "none"}`,
  ].join("\n");
}

function buildCustomerSection(ci: CustomerInfo | null): string {
  if (!ci) return "## Customer Payment Method\nUnavailable";
  return [
    "## Customer Payment Method",
    `Name: ${ci.name}`,
    `Email: ${ci.email}`,
    `Default Payment Method: ${ci.default_payment_method ?? "none"}`,
    `Default Source: ${ci.default_source ?? "none"}`,
    `Payment Method Valid: ${String(ci.payment_method_valid)}`,
    `Balance: ${ci.balance}`,
    `Delinquent: ${String(ci.delinquent)}`,
  ].join("\n");
}

function buildSubscriptionSection(si: SubscriptionInfo): string {
  return [
    "## Post-Acceptance Subscription",
    `ID: ${si.id}`,
    `Status: ${si.status}`,
    `Current Period Start: ${si.current_period_start}`,
    `Current Period End: ${si.current_period_end}`,
    `Default Payment Method: ${si.default_payment_method ?? "none"}`,
    `Item Count: ${String(si.item_count)}`,
  ].join("\n");
}

// ─── Handler ─────────────────────────────────────────────────────

export const quoteAcceptanceVerifierHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown>;
  validateRequiredString(p, "quote_id");
  const params = rawParams as unknown as QuoteAcceptanceVerifierParams;

  // Step 1: Fetch quote (CRITICAL — all other calls depend on it)
  const quote = await fetchQuote(ctx, params.quote_id);

  // Step 2: Fetch line items, customer, and subscription in parallel
  const subPromise: Promise<SubscriptionResponse | null> = quote.subscription
    ? fetchSubscription(ctx, quote.subscription)
    : Promise.resolve(null);

  const [r2, r3, r4] = await Promise.allSettled([
    fetchLineItems(ctx, params.quote_id),
    fetchCustomer(ctx, quote.customer),
    subPromise,
  ]);

  const lineItemsResp = r2.status === "fulfilled" ? r2.value : { data: [], has_more: false };
  const customerResp = r3.status === "fulfilled" ? r3.value : null;
  const subscriptionResp = r4.status === "fulfilled" ? r4.value : null;

  const degraded: string[] = [];
  if (r2.status === "rejected") degraded.push("LineItems");
  if (r3.status === "rejected") degraded.push("Customer");
  if (r4.status === "rejected") degraded.push("Subscription");

  // Step 3: Transform
  const quoteSummary = extractQuoteSummary(quote);
  const lineItems = extractLineItems(lineItemsResp);
  const customerInfo = extractCustomerInfo(customerResp);
  const subscriptionInfo = extractSubscriptionInfo(subscriptionResp);
  const acceptanceGate = computeAcceptanceGate(quoteSummary, customerInfo, subscriptionInfo);

  // Step 4: Format output
  const budget = getTokenBudget("detailed", ctx.env);
  const maxResults = getMaxResults("detailed");
  const total = lineItems.length;
  const shown = lineItems.slice(0, maxResults);

  const headers = ["Description", "Price ID", "Qty", "Amount", "Billing Interval"];
  const rows: Record<string, string>[] = shown.map((li) => ({
    "Description": li.description,
    "Price ID": li.price_id,
    "Qty": String(li.quantity),
    "Amount": formatAmount(li.amount_total, li.currency),
    "Billing Interval": li.billing_interval,
  }));

  const contextLine = `Quote ${params.quote_id} | Status: ${quoteSummary.status} | Customer: ${customerInfo?.name ?? "N/A"} | Gate: ${acceptanceGate}`;
  const sections: string[] = [
    contextLine,
    buildGateSection(acceptanceGate, quoteSummary),
    buildQuoteSection(quoteSummary),
    `## Line Items\n${formatCSV(headers, rows)}`,
    buildCustomerSection(customerInfo),
  ];

  if (subscriptionInfo !== null) {
    sections.push(buildSubscriptionSection(subscriptionInfo));
  }

  const content = sections.join("\n\n");
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, total, shown.length, 0,
  );

  // Step 5: Hints
  const hints: string[] = [
    "Quote status values: draft=not yet finalized, open=ready for acceptance, accepted=converted to subscription, canceled=voided",
    "Payment method validity is determined by customer.invoice_settings.default_payment_method or customer.default_source being non-null",
    "Post-acceptance subscription section only appears when the quote has been accepted and a subscription was created",
  ];

  if (acceptanceGate === "BLOCKED_NO_PAYMENT_METHOD") {
    hints.push("Customer has no default payment method — billing will fail at subscription start. Ask customer to add a payment method before accepting this quote.");
  }
  if (acceptanceGate === "BLOCKED_EXPIRED") {
    hints.push(`Quote ${params.quote_id} has passed its expiration date. A new quote must be created or the existing one must be re-finalized with a new expiry.`);
  }
  if (acceptanceGate === "BLOCKED_NOT_FINALIZED") {
    hints.push("Quote is still in draft status and must be finalized before it can be presented to or accepted by the customer.");
  }
  if (acceptanceGate === "ACCEPTED_SUBSCRIPTION_ISSUE") {
    const subId = quoteSummary.subscription ?? "unknown";
    hints.push(`Quote was accepted but the resulting subscription status is not active. Investigate subscription ${subId} immediately to prevent incorrect billing.`);
  }
  if (customerInfo?.delinquent === true) {
    hints.push("Customer account is marked delinquent. Accepting this quote may result in immediate payment failure on the first subscription invoice.");
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};

void QuoteAcceptanceVerifierInput;
