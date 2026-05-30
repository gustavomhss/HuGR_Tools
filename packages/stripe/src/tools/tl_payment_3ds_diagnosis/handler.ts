import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { Payment3dsDiagnosisInput } from "./schema.js";
import type {
  Payment3dsDiagnosisParams,
  PaymentIntentDetail,
  PaymentIntentListResponse,
  PaymentMethodDetail,
  RedirectAnalysis,
  TestCardGuidance,
  SiblingPiRow,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/stripe-output.js";
import { noDataError, validateRequiredString} from "../../adapter/stripe-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchPaymentIntent(
  ctx: ToolContext<StripeClient>,
  intentId: string,
): Promise<PaymentIntentDetail> {
  return ctx.provider.get<PaymentIntentDetail>(`/v1/payment_intents/${intentId}`, {});
}

async function fetchSiblingIntents(
  ctx: ToolContext<StripeClient>,
  params: { customer: string; limit: number },
): Promise<PaymentIntentListResponse> {
  const qp: Record<string, string> = {
    customer: params.customer,
    limit: String(params.limit ?? 100),
  };
  return ctx.provider.get<PaymentIntentListResponse>("/v1/payment_intents", qp);
}

async function fetchPaymentMethod(
  ctx: ToolContext<StripeClient>,
  paymentMethodId: string,
): Promise<PaymentMethodDetail> {
  return ctx.provider.get<PaymentMethodDetail>(`/v1/payment_methods/${paymentMethodId}`, {});
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeRedirectAnalysis(nextAction: PaymentIntentDetail["next_action"]): RedirectAnalysis {
  if (!nextAction) {
    return { auth_required: false, redirect_url: null, return_url: null, auth_method: null };
  }
  if (nextAction.type === "redirect_to_url") {
    return {
      auth_required: true,
      redirect_url: nextAction.redirect_to_url?.url ?? null,
      return_url: nextAction.redirect_to_url?.return_url ?? null,
      auth_method: "redirect_to_url",
    };
  }
  if (nextAction.type === "use_stripe_sdk") {
    return { auth_required: true, redirect_url: null, return_url: null, auth_method: "use_stripe_sdk" };
  }
  return { auth_required: true, redirect_url: null, return_url: null, auth_method: nextAction.type };
}

const TEST_CARDS = [
  { card_number: "4000002500003155", scenario: "Triggers requires_authentication (3DS required)" },
  { card_number: "4000000000003063", scenario: "Simulates 3DS authentication success" },
  { card_number: "4000008400001629", scenario: "Simulates 3DS authentication failure (card declined)" },
];

function computeTestCardGuidance(
  pi: PaymentIntentDetail,
  pm: PaymentMethodDetail | null,
): TestCardGuidance {
  if (pi.livemode) {
    return { test_cards: [], note: "Test card guidance is only available in test mode" };
  }
  if (!pm || pm.type !== "card") {
    return { test_cards: [], note: "Test card guidance applies to card payment methods only" };
  }
  return {
    test_cards: TEST_CARDS,
    note: "Use these test card numbers on your Stripe test integration to reproduce and validate the 3DS flow",
  };
}

// ─── Output builders ─────────────────────────────────────────────

function buildDiagSummary(pi: PaymentIntentDetail): string {
  const lines = [
    `Intent ID: ${pi.id}`,
    `Status: ${pi.status}`,
    `Amount: ${(pi.amount / 100).toFixed(2)} ${pi.currency.toUpperCase()}`,
    `Customer: ${pi.customer ?? "N/A (guest checkout)"}`,
    `Payment Method: ${pi.payment_method ?? "N/A"}`,
    `Live Mode: ${pi.livemode}`,
    `Created: ${new Date(pi.created * 1000).toISOString()}`,
  ];
  return `## 3DS Diagnosis Summary\n${lines.join("\n")}`;
}

function buildNextActionSection(ra: RedirectAnalysis): string {
  const lines = [
    `Auth Required: ${ra.auth_required}`,
    `Auth Method: ${ra.auth_method ?? "N/A"}`,
    `Redirect URL: ${ra.redirect_url ?? "N/A"}`,
    `Return URL: ${ra.return_url ?? "N/A"}`,
  ];
  return `## Next Action Details\n${lines.join("\n")}`;
}

function buildPmSection(pm: PaymentMethodDetail | null): string {
  if (!pm) return "## Payment Method 3DS Capability\nNo payment method attached or payment method unavailable.";
  const lines = [
    `PM ID: ${pm.id}`,
    `Type: ${pm.type}`,
    `Brand: ${pm.card?.brand ?? "N/A"}`,
    `Last4: ${pm.card?.last4 ?? "N/A"}`,
    `Country: ${pm.card?.country ?? "N/A"}`,
    `3DS Supported: ${pm.card?.three_d_secure_usage?.supported ?? "N/A"}`,
  ];
  return `## Payment Method 3DS Capability\n${lines.join("\n")}`;
}

function buildSiblingSection(siblings: SiblingPiRow[]): string {
  if (siblings.length === 0) {
    return "## Other Stuck PaymentIntents\nNo other stuck PaymentIntents found for this customer.";
  }
  const headers = ["ID", "Amount", "Currency", "Created"];
  const rows: Record<string, string>[] = siblings.map((pi) => ({
    "ID": pi.id,
    "Amount": (pi.amount / 100).toFixed(2),
    "Currency": pi.currency.toUpperCase(),
    "Created": new Date(pi.created * 1000).toISOString(),
  }));
  return `## Other Stuck PaymentIntents\n${formatCSV(headers, rows)}`;
}

function buildTestCardSection(guidance: TestCardGuidance): string {
  if (guidance.test_cards.length === 0) {
    return `## Test-Mode Reproduction Guide\n${guidance.note}`;
  }
  const cards = guidance.test_cards.map((tc) => `- ${tc.card_number}: ${tc.scenario}`).join("\n");
  return `## Test-Mode Reproduction Guide\n${guidance.note}\n\n${cards}`;
}

function buildHints(
  pi: PaymentIntentDetail,
  ra: RedirectAnalysis,
  siblings: SiblingPiRow[],
  pm: PaymentMethodDetail | null,
  degraded: string[],
): string[] {
  const hints: string[] = [
    "PaymentIntent status=requires_action means the customer must complete an authentication step (e.g., 3DS redirect, OTP) before the payment can proceed.",
    "next_action.type 'redirect_to_url' requires a client-side redirect to the Stripe-hosted authentication page; 'use_stripe_sdk' requires calling stripe.handleCardAction() or stripe.confirmCardPayment() with the client_secret.",
    "In test mode, card 4000002500003155 triggers requires_authentication (3DS required); 4000000000003063 simulates 3DS authentication success; 4000008400001629 simulates 3DS authentication failure.",
    "All monetary amounts are in the smallest currency unit (e.g., cents for USD). Divide by 100 to display in major currency units.",
  ];
  if (!pi.livemode) {
    hints.push("Test mode detected. Use test card 4000002500003155 to reproduce 3DS required, 4000000000003063 to authenticate successfully, and 4000008400001629 to simulate 3DS failure.");
  }
  if (ra.auth_method === "redirect_to_url" && ra.redirect_url !== null) {
    hints.push("3DS redirect URL found. Verify that the return_url is correctly configured in your integration and that the redirect loop completes back to your application after authentication.");
  }
  if (ra.auth_method === "use_stripe_sdk") {
    hints.push("This PaymentIntent requires stripe.handleCardAction() or stripe.confirmCardPayment() on the client side. Ensure Stripe.js is loaded and the client_secret is passed correctly to the method.");
  }
  if (siblings.length > 0) {
    hints.push(`${siblings.length} other PaymentIntent(s) for this customer are also stuck in requires_action. This may indicate a systematic issue with the 3DS authentication flow or return URL configuration.`);
  }
  if (pm?.card?.three_d_secure_usage?.supported === false) {
    hints.push("This card does not support 3DS. The requires_action status may indicate a different authentication type is required or a configuration issue on the payment method.");
  }
  if (!ra.auth_required) {
    hints.push("No pending next_action found on this PaymentIntent. The status may have already transitioned or the intent may have expired. Check the created timestamp and consider fetching the latest state.");
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const payment3dsDiagnosisHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown>;
  validateRequiredString(p, "payment_intent_id");
  const params = rawParams as unknown as Payment3dsDiagnosisParams;

  // Step 1: Fetch c1 (CRITICAL)
  const piDetails = await fetchPaymentIntent(ctx, params.payment_intent_id);
  if (!piDetails) throw noDataError("PaymentIntent", params.payment_intent_id);

  // Step 2: Fetch c2 and c3 in parallel (ENRICHMENT, conditional on c1 fields)
  const siblingPromise: Promise<PaymentIntentListResponse> = piDetails.customer
    ? fetchSiblingIntents(ctx, { customer: piDetails.customer, limit: params.sibling_limit ?? 10 })
    : Promise.resolve({ data: [], has_more: false });

  const pmPromise: Promise<PaymentMethodDetail | null> = piDetails.payment_method
    ? fetchPaymentMethod(ctx, piDetails.payment_method)
    : Promise.resolve(null);

  const [siblingSettled, pmSettled] = await Promise.allSettled([siblingPromise, pmPromise]);

  const degraded: string[] = [];
  let siblingData: PaymentIntentListResponse = { data: [], has_more: false };
  let pmData: PaymentMethodDetail | null = null;

  if (siblingSettled.status === "fulfilled") {
    siblingData = siblingSettled.value as unknown as PaymentIntentListResponse;
  } else if (piDetails.customer) {
    degraded.push("SiblingPaymentIntents");
  }
  if (pmSettled.status === "fulfilled") {
    pmData = pmSettled.value as unknown as PaymentMethodDetail | null;
  } else if (piDetails.payment_method) {
    degraded.push("PaymentMethod");
  }

  // Step 3: Transform (t2–t6)
  // t2: filter siblings — exclude self, keep requires_action only
  const siblingPis: SiblingPiRow[] = (siblingData.data ?? [])
    .filter((pi) => pi.id !== params.payment_intent_id && pi.status === "requires_action")
    .map((pi) => ({ id: pi.id, amount: pi.amount, currency: pi.currency, created: pi.created }));

  // t4: redirect analysis
  const redirectAnalysis = computeRedirectAnalysis(piDetails.next_action);

  // t5: test card guidance
  const testCardGuidance = computeTestCardGuidance(piDetails, pmData);

  // Step 4: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const shownSiblings = siblingPis.slice(0, maxResults);
  const total = Math.max(siblingPis.length, 1);
  const shown = Math.max(shownSiblings.length, 1);

  const contextLine = `Diagnosing PaymentIntent ${params.payment_intent_id} — status: ${piDetails.status}, next_action: ${piDetails.next_action?.type ?? "none"}`;

  const content = [
    contextLine,
    "",
    buildDiagSummary(piDetails),
    "",
    buildNextActionSection(redirectAnalysis),
    "",
    buildPmSection(pmData),
    "",
    buildSiblingSection(shownSiblings),
    "",
    buildTestCardSection(testCardGuidance),
  ].join("\n");

  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shown, 0);

  // Step 5: Hints
  const hints = buildHints(piDetails, redirectAnalysis, siblingPis, pmData, degraded);

  return { content: trimmed, hints, pagination };
};

void Payment3dsDiagnosisInput;
