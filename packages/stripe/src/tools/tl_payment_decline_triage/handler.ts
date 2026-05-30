import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { PaymentDeclineTriageInput } from "./schema.js";
import type { PaymentDeclineTriageParams } from "./types.js";
import type {
  CustomerData,
  CustomerListResponse,
  CheckoutSessionData,
  CheckoutSessionListResponse,
  PaymentIntentData,
  DeclineSummary,
} from "./types.js";
import {
  formatCSV,
  enforceTokenBudget,
  getTokenBudget,
  getMaxResults,
} from "../../adapter/stripe-output.js";
import { noDataError, validateRequiredString} from "../../adapter/stripe-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchCustomer(
  ctx: ToolContext<StripeClient>,
  email: string,
): Promise<CustomerListResponse> {
  return ctx.provider.get<CustomerListResponse>("/v1/customers", { email, limit: "1" });
}

async function fetchCheckoutSessions(
  ctx: ToolContext<StripeClient>,
  customerId: string,
  lookbackDays: number,
): Promise<CheckoutSessionListResponse> {
  const createdGte = Math.floor(Date.now() / 1000) - lookbackDays * 86400;
  return ctx.provider.get<CheckoutSessionListResponse>("/v1/checkout/sessions", {
    customer: customerId,
    limit: "10",
    "created[gte]": String(createdGte),
  });
}

async function fetchCheckoutSession(
  ctx: ToolContext<StripeClient>,
  sessionId: string,
): Promise<CheckoutSessionData> {
  return ctx.provider.get<CheckoutSessionData>(`/v1/checkout/sessions/${sessionId}`, {});
}

async function fetchPaymentIntent(
  ctx: ToolContext<StripeClient>,
  intentId: string,
): Promise<PaymentIntentData> {
  return ctx.provider.get<PaymentIntentData>(`/v1/payment_intents/${intentId}`, {});
}

// ─── Compute / Derive helpers ────────────────────────────────────

function computeRootCauseCategory(errorCode: string | null): string {
  if (errorCode === "card_declined") return "CARD_DECLINED";
  if (errorCode === "insufficient_funds") return "INSUFFICIENT_FUNDS";
  if (errorCode === "expired_card") return "EXPIRED_CARD";
  if (errorCode === "incorrect_cvc") return "CVC_FAILURE";
  if (errorCode === "processing_error") return "PROCESSING_ERROR";
  if (errorCode === null) return "NO_ERROR_RECORDED";
  return "OTHER";
}

function buildCustomerSection(c: CustomerData): string {
  return [
    "## Customer Identity",
    `ID: ${c.id}`,
    `Email: ${c.email}`,
    `Name: ${c.name ?? "N/A"}`,
    `Created: ${new Date(c.created * 1000).toISOString()}`,
  ].join("\n");
}

function buildDeclineSection(d: DeclineSummary): string {
  return [
    "## Decline Details",
    `PaymentIntent ID: ${d.payment_intent_id}`,
    `PI Status: ${d.pi_status}`,
    `Amount: ${d.amount_cents} ${d.currency.toUpperCase()}`,
    `Error Code: ${d.error_code ?? "none"}`,
    `Decline Code: ${d.decline_code ?? "none"}`,
    `Error Type: ${d.error_type ?? "none"}`,
    `Error Message: ${d.error_message ?? "none"}`,
    `Root Cause Category: ${d.root_cause_category}`,
  ].join("\n");
}

// ─── Handler ─────────────────────────────────────────────────────

export const paymentDeclineTriageHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown>;
  validateRequiredString(p, "customer_email");
  const params = rawParams as unknown as PaymentDeclineTriageParams;

  // Step 1+2: Fetch and transform (sequential — each call depends on previous)
  const customerResp = await fetchCustomer(ctx, params.customer_email);
  if (!customerResp.data || customerResp.data.length === 0) {
    throw noDataError("Customer", `No customer found with email ${params.customer_email}`);
  }
  const customer = customerResp.data[0]!;

  const sessionsResp = await fetchCheckoutSessions(ctx, customer.id, params.lookback_days ?? 7);
  const sessionList = (sessionsResp.data ?? [])
    .filter((s) => s.payment_intent != null)
    .sort((a, b) => b.created - a.created)
    .slice(0, 5);
  if (sessionList.length === 0) {
    // No checkout sessions with PaymentIntent — return clean triage report
    const totalSessions = sessionsResp.data?.length ?? 0;
    const content = [
      `Decline triage for ${params.customer_email} — no checkout sessions with a PaymentIntent found in the last ${params.lookback_days ?? 7} days`,
      "",
      buildCustomerSection(customer),
      "",
      "## Checkout Sessions (last 5 with PaymentIntent)",
      `${totalSessions} checkout session(s) found, but none have an associated PaymentIntent.`,
      "",
      "## Decline Details",
      "No payment decline to analyze — no PaymentIntent-linked checkout sessions in the lookback window.",
    ].join("\n");
    const hints = [
      "No checkout sessions with a linked PaymentIntent were found. The customer may not have completed the checkout flow.",
      "Increase the lookback_days parameter to search a wider window.",
      "PaymentIntent status values: requires_payment_method=awaiting valid card, requires_action=3DS or further action required, processing=payment in flight, succeeded=paid, canceled=abandoned.",
    ];
    return { content, hints };
  }

  const targetSessionId = params.session_id ?? sessionList[0]!.id;
  const targetSession = await fetchCheckoutSession(ctx, targetSessionId);
  if (!targetSession.payment_intent) {
    throw noDataError("PaymentIntent", "Selected checkout session has no associated PaymentIntent");
  }

  const paymentIntent = await fetchPaymentIntent(ctx, targetSession.payment_intent);
  const lpe = paymentIntent.last_payment_error;
  const declineSummary: DeclineSummary = {
    payment_intent_id: paymentIntent.id,
    pi_status: paymentIntent.status,
    amount_cents: paymentIntent.amount,
    currency: paymentIntent.currency,
    error_code: lpe?.code ?? null,
    decline_code: lpe?.decline_code ?? null,
    error_type: lpe?.type ?? null,
    error_message: lpe?.message ?? null,
    error_param: lpe?.param ?? null,
    root_cause_category: computeRootCauseCategory(lpe?.code ?? null),
  };

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = sessionList.length;
  const shown = sessionList.slice(0, maxResults);

  const headers = ["Session ID", "Status", "Payment Status", "Amount", "Currency", "Created"];
  const rows: Record<string, string>[] = shown.map((s) => ({
    "Session ID": s.id,
    "Status": s.status,
    "Payment Status": s.payment_status,
    "Amount": String(s.amount_total),
    "Currency": s.currency.toUpperCase(),
    "Created": new Date(s.created * 1000).toISOString(),
  }));
  const sessionsSection = `## Checkout Sessions (last 5 with PaymentIntent)\n${formatCSV(headers, rows)}`;
  const contextLine = `Decline triage for ${params.customer_email} — session ${targetSession.id} | PaymentIntent ${declineSummary.payment_intent_id} | Category: ${declineSummary.root_cause_category}`;
  const content = `${contextLine}\n\n${buildCustomerSection(customer)}\n\n${sessionsSection}\n\n${buildDeclineSection(declineSummary)}`;

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, total, shown.length, 0,
  );

  // Step 4: Hints
  const hints: string[] = [
    "PaymentIntent status values: requires_payment_method=awaiting valid card, requires_action=3DS or further action required, processing=payment in flight, succeeded=paid, canceled=abandoned.",
    "Common Stripe error codes: card_declined (contact issuer), insufficient_funds (add funds or use different card), expired_card (update card), incorrect_cvc (re-enter CVC), processing_error (retry).",
    "last_payment_error.decline_code provides the issuer-specific reason; last_payment_error.code is the Stripe-level error category.",
  ];
  if (declineSummary.decline_code === "do_not_honor") {
    hints.push("Issuer returned do_not_honor — bank blocked the charge without a specific reason. Customer should contact their card issuer or use a different payment method.");
  }
  if (declineSummary.error_code === "insufficient_funds") {
    hints.push("Insufficient funds decline. Advise customer to use a different card or ensure sufficient balance before retrying.");
  }
  if (declineSummary.error_code === "expired_card") {
    hints.push("Expired card detected. Customer must update their payment method in the billing portal before retrying.");
  }
  if (declineSummary.error_type === "invalid_request_error") {
    hints.push("Invalid request error indicates a configuration or integration issue, not a customer action. Escalate to payments_integration_engineer with the PaymentIntent ID.");
  }
  if (declineSummary.error_code === null) {
    hints.push("No last_payment_error recorded on this PaymentIntent. The intent may not have been charged or the error was cleared by a subsequent action. Review pi_status for context.");
  }

  return { content: trimmed, hints, pagination };
};

void PaymentDeclineTriageInput;
