import { describe, it, expect, vi, afterEach } from "vitest";
import { paymentFailureTriageHandler } from "./handler.js";
import { StripeClient } from "../../stripe/client.js";
import type { ToolContext } from "../../server.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext {
  return { stripe: new StripeClient({ apiToken: "sk_test_token_for_unit_tests_only_1234567890" }) };
}

function mockMultiUrl(responses: { charges: unknown; paymentIntents: unknown; piDetail: unknown; pmDetail: unknown }) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/v1/payment_methods/")) return new Response(JSON.stringify(responses.pmDetail), { status: 200, headers: { "Content-Type": "application/json" } });
    if (url.includes("/payment_intents/pi")) return new Response(JSON.stringify(responses.piDetail), { status: 200, headers: { "Content-Type": "application/json" } });
    if (url.includes("/v1/payment_intents")) return new Response(JSON.stringify(responses.paymentIntents), { status: 200, headers: { "Content-Type": "application/json" } });
    if (url.includes("/v1/charges")) return new Response(JSON.stringify(responses.charges), { status: 200, headers: { "Content-Type": "application/json" } });
    return new Response("Not Found", { status: 404 });
  });
}

const c1HappyData = { data: [
  { id: "ch_1", amount: 2000, currency: "usd", status: "failed", failure_code: "card_declined", failure_message: "Your card was declined.", payment_intent: "pi_1", payment_method: "pm_1", created: 1710000000 },
  { id: "ch_2", amount: 5000, currency: "usd", status: "failed", failure_code: "card_declined", failure_message: "Your card was declined.", payment_intent: "pi_2", payment_method: "pm_1", created: 1710000060 },
  { id: "ch_3", amount: 3000, currency: "usd", status: "failed", failure_code: "insufficient_funds", failure_message: "Insufficient funds.", payment_intent: "pi_3", payment_method: "pm_2", created: 1710000120 },
  { id: "ch_4", amount: 1500, currency: "usd", status: "failed", failure_code: "card_declined", failure_message: "Declined.", payment_intent: "pi_4", payment_method: "pm_1", created: 1710000180 },
  { id: "ch_5", amount: 9900, currency: "usd", status: "failed", failure_code: "expired_card", failure_message: "Expired.", payment_intent: "pi_5", payment_method: "pm_3", created: 1710000240 },
  { id: "ch_6", amount: 4400, currency: "usd", status: "failed", failure_code: "insufficient_funds", failure_message: "Insufficient.", payment_intent: null, payment_method: "pm_2", created: 1710000300 },
  { id: "ch_7", amount: 7000, currency: "usd", status: "failed", failure_code: "card_declined", failure_message: "Declined.", payment_intent: null, payment_method: "pm_1", created: 1710000360 },
  { id: "ch_8", amount: 2200, currency: "usd", status: "succeeded", failure_code: null, failure_message: null, payment_intent: "pi_8", payment_method: "pm_4", created: 1710000420 },
  { id: "ch_9", amount: 8800, currency: "usd", status: "succeeded", failure_code: null, failure_message: null, payment_intent: "pi_9", payment_method: "pm_5", created: 1710000480 },
  { id: "ch_10", amount: 3300, currency: "usd", status: "succeeded", failure_code: null, failure_message: null, payment_intent: "pi_10", payment_method: "pm_6", created: 1710000540 },
], has_more: false };

const c2HappyData = { data: [
  { id: "pi_1", status: "requires_action", amount: 2000, currency: "usd", payment_method: "pm_1", last_payment_error: { code: "authentication_required", message: "Auth required.", type: "card_error" }, created: 1710000000 },
  { id: "pi_2", status: "requires_payment_method", amount: 5000, currency: "usd", payment_method: null, last_payment_error: { code: "card_declined", message: "Declined.", type: "card_error" }, created: 1710000060 },
  { id: "pi_3", status: "requires_action", amount: 3000, currency: "usd", payment_method: "pm_2", last_payment_error: null, created: 1710000120 },
  { id: "pi_8", status: "succeeded", amount: 2200, currency: "usd", payment_method: "pm_4", last_payment_error: null, created: 1710000420 },
  { id: "pi_9", status: "succeeded", amount: 8800, currency: "usd", payment_method: "pm_5", last_payment_error: null, created: 1710000480 },
], has_more: false };

const c3HappyData = { id: "pi_1", status: "requires_action", amount: 2000, currency: "usd", payment_method: "pm_1", last_payment_error: { code: "authentication_required", message: "Auth required.", type: "card_error", decline_code: null, charge: "ch_1" }, next_action: { type: "use_stripe_sdk" }, created: 1710000000, metadata: {} };
const c4HappyData = { id: "pm_1", type: "card", card: { brand: "visa", last4: "4242", funding: "credit", country: "US", exp_month: 12, exp_year: 2026 }, customer: "cus_abc", livemode: true, created: 1709000000 };

describe("paymentFailureTriageHandler", () => {
  it("happy path — failure codes aggregated, stuck PIs counted, card details shown", async () => {
    globalThis.fetch = mockMultiUrl({ charges: c1HappyData, paymentIntents: c2HappyData, piDetail: c3HappyData, pmDetail: c4HappyData });
    const result = await paymentFailureTriageHandler({ created_gte: 1710000000, created_lte: 1710000600, limit: 100, currency: null }, makeCtx());
    // Section headers
    expect(result.content).toContain("## Triage Summary");
    expect(result.content).toContain("## Failure Code Frequency");
    expect(result.content).toContain("## Stuck PaymentIntents by Status");
    expect(result.content).toContain("## Representative Stuck PaymentIntent Detail");
    expect(result.content).toContain("## Payment Method Profile");
    // Summary KV
    expect(result.content).toContain("Total Charges: 10");
    expect(result.content).toContain("Failed Charges: 7");
    expect(result.content).toContain("Failure Rate: 70.0%");
    expect(result.content).toContain("Total PaymentIntents: 5");
    expect(result.content).toContain("Stuck PaymentIntents: 3");
    expect(result.content).toContain("Top Failure Code: card_declined");
    expect(result.content).toContain("Top Failure Code Count: 4");
    expect(result.content).toContain("Charges Has More: false");
    expect(result.content).toContain("PIs Has More: false");
    // Failure code CSV headers
    expect(result.content).toContain("Failure Code");
    expect(result.content).toContain("Count");
    expect(result.content).toContain("Percentage");
    // Failure code values — sorted DESC by count
    expect(result.content).toContain("card_declined");
    expect(result.content).toContain("57.1%");
    expect(result.content).toContain("insufficient_funds");
    expect(result.content).toContain("28.6%");
    expect(result.content).toContain("expired_card");
    expect(result.content).toContain("14.3%");
    // Stuck PI by status CSV headers
    expect(result.content).toContain("Status");
    // Representative PI detail KV
    expect(result.content).toContain("ID: pi_1");
    expect(result.content).toContain("Status: requires_action");
    expect(result.content).toContain("Error Code: authentication_required");
    expect(result.content).toContain("Next Action: use_stripe_sdk");
    expect(result.content).toContain("Decline Code: none");
    // Payment method profile KV
    expect(result.content).toContain("ID: pm_1");
    expect(result.content).toContain("Type: card");
    expect(result.content).toContain("Card Brand: visa");
    expect(result.content).toContain("Card Last4: 4242");
    expect(result.content).toContain("Card Funding: credit");
    expect(result.content).toContain("Card Country: US");
    expect(result.content).toContain("Expiry: 12/2026");
    expect(result.content).toContain("Live Mode: true");
    // Context line
    expect(result.content).toContain("10 charges");
    expect(result.content).toContain("5 payment intents");
    expect(result.content).toContain("7 failed charges");
    expect(result.content).toContain("70.0%");
    expect(result.content).toContain("3 stuck PaymentIntents");
    // Static hints
    expect(result.hints.some((h) => h.includes("card_declined, insufficient_funds, expired_card"))).toBe(true);
    expect(result.hints.some((h) => h.includes("requires_action (awaiting 3DS"))).toBe(true);
    expect(result.hints.some((h) => h.includes("smallest currency unit"))).toBe(true);
    expect(result.hints.some((h) => h.includes("max 100 records"))).toBe(true);
    // Conditional hints
    expect(result.hints.some((h) => h.includes("systemic issue"))).toBe(true);
    expect(result.hints.some((h) => h.includes("3 PaymentIntents are stuck"))).toBe(true);
  });

  it("error — primary Charge LIST returns 500", async () => {
    globalThis.fetch = vi.fn(async () => new Response("Internal Server Error", { status: 500 }));
    await expect(paymentFailureTriageHandler({ created_gte: 1710000000, limit: 100, currency: null }, makeCtx())).rejects.toThrow();
  });

  it("edge case — no charges in window", async () => {
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ data: [], has_more: false }), { status: 200, headers: { "Content-Type": "application/json" } }));
    await expect(paymentFailureTriageHandler({ created_gte: 1710000000, created_lte: 1710000600, limit: 100, currency: null }, makeCtx())).rejects.toThrow();
  });

  it("partial failure — c3 PI detail returns 404", async () => {
    const c1Partial = { data: [
      { id: "ch_1", amount: 2000, currency: "usd", status: "failed", failure_code: "card_declined", failure_message: "Declined.", payment_intent: "pi_1", payment_method: "pm_1", created: 1710000000 },
    ], has_more: false };
    const c2Partial = { data: [
      { id: "pi_1", status: "requires_payment_method", amount: 2000, currency: "usd", payment_method: null, last_payment_error: { code: "card_declined", message: "Declined.", type: "card_error" }, created: 1710000000 },
    ], has_more: false };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/payment_intents/pi")) return new Response("Not found", { status: 404 });
      if (url.includes("/v1/payment_intents")) return new Response(JSON.stringify(c2Partial), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/v1/charges")) return new Response(JSON.stringify(c1Partial), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });

    const result = await paymentFailureTriageHandler({ created_gte: 1710000000, created_lte: 1710000600, limit: 100, currency: null }, makeCtx());
    expect(result.content).toContain("Representative Stuck PaymentIntent Detail");
    expect(result.content).toContain("Not available");
    expect(result.content).toContain("Payment Method Profile");
    // PM profile also not available since pi detail failed
    const pmSection = result.content.split("## Payment Method Profile")[1] ?? "";
    expect(pmSection).toContain("Not available");
  });

  it("no stuck PIs yields Not available for representative detail", async () => {
    const c1NoFail = { data: [{ id: "ch_1", amount: 2000, currency: "usd", status: "succeeded", failure_code: null, failure_message: null, payment_intent: "pi_1", payment_method: "pm_1", created: 1710000000 }], has_more: false };
    const c2NoStuck = { data: [{ id: "pi_1", status: "succeeded", amount: 2000, currency: "usd", payment_method: "pm_1", last_payment_error: null, created: 1710000000 }], has_more: false };
    globalThis.fetch = mockMultiUrl({ charges: c1NoFail, paymentIntents: c2NoStuck, piDetail: {}, pmDetail: {} });
    const result = await paymentFailureTriageHandler({ created_gte: 1710000000, limit: 100, currency: null }, makeCtx());
    expect(result.content).toContain("Stuck PaymentIntents: 0");
    expect(result.content).toContain("No stuck PaymentIntents.");
    expect(result.content).toContain("No failures recorded.");
    expect(result.content).toContain("Failure Rate: 0.0%");
  });

  it("test mode payment method triggers livemode hint", async () => {
    const c4TestMode = { ...c4HappyData, livemode: false };
    globalThis.fetch = mockMultiUrl({ charges: c1HappyData, paymentIntents: c2HappyData, piDetail: c3HappyData, pmDetail: c4TestMode });
    const result = await paymentFailureTriageHandler({ created_gte: 1710000000, created_lte: 1710000600, limit: 100, currency: null }, makeCtx());
    expect(result.content).toContain("Live Mode: false");
    expect(result.hints.some((h) => h.includes("test mode"))).toBe(true);
    expect(result.hints.some((h) => h.includes("livemode=false"))).toBe(true);
  });

  it("has_more on charges triggers truncation hint", async () => {
    const c1More = { ...c1HappyData, has_more: true };
    globalThis.fetch = mockMultiUrl({ charges: c1More, paymentIntents: c2HappyData, piDetail: c3HappyData, pmDetail: c4HappyData });
    const result = await paymentFailureTriageHandler({ created_gte: 1710000000, created_lte: 1710000600, limit: 100, currency: null }, makeCtx());
    expect(result.content).toContain("Charges Has More: true");
    expect(result.hints.some((h) => h.includes("truncated"))).toBe(true);
    expect(result.hints.some((h) => h.includes("has_more=true"))).toBe(true);
  });

  it("failure codes sorted DESC by count", async () => {
    globalThis.fetch = mockMultiUrl({ charges: c1HappyData, paymentIntents: c2HappyData, piDetail: c3HappyData, pmDetail: c4HappyData });
    const result = await paymentFailureTriageHandler({ created_gte: 1710000000, created_lte: 1710000600, limit: 100, currency: null }, makeCtx());
    const cdIdx = result.content.indexOf("card_declined");
    const ifIdx = result.content.indexOf("insufficient_funds");
    const ecIdx = result.content.indexOf("expired_card");
    expect(cdIdx).toBeLessThan(ifIdx);
    expect(ifIdx).toBeLessThan(ecIdx);
  });
  // ─── Mutation-killing assertions ─────────────────────────────────

  it("kills Stryker mutations: no Stryker content", async () => {
    globalThis.fetch = mockMultiUrl({ charges: c1HappyData, paymentIntents: c2HappyData, piDetail: c3HappyData, pmDetail: c4HappyData });
    const r = await paymentFailureTriageHandler({ created_gte: 1710000000, created_lte: 1710000600, limit: 100, currency: null }, makeCtx());
    expect(r.content).not.toContain("Stryker was here");
  });

  it("kills EqualityOperator: failure rate > 20% triggers systemic hint", async () => {
    globalThis.fetch = mockMultiUrl({ charges: c1HappyData, paymentIntents: c2HappyData, piDetail: c3HappyData, pmDetail: c4HappyData });
    const r = await paymentFailureTriageHandler({ created_gte: 1710000000, created_lte: 1710000600, limit: 100, currency: null }, makeCtx());
    expect(r.hints.some((h) => h.includes("above 20% threshold"))).toBe(true);
    expect(r.hints.some((h) => h.includes("systemic issue"))).toBe(true);
  });

  it("kills EqualityOperator: 0% failure rate does NOT trigger systemic hint", async () => {
    const c1NoFail = { data: [{ id: "ch_ok", amount: 2000, currency: "usd", status: "succeeded", failure_code: null, failure_message: null, payment_intent: "pi_ok", payment_method: "pm_1", created: 1710000000 }], has_more: false };
    const c2NoStuck = { data: [{ id: "pi_ok", status: "succeeded", amount: 2000, currency: "usd", payment_method: "pm_1", last_payment_error: null, created: 1710000000 }], has_more: false };
    globalThis.fetch = mockMultiUrl({ charges: c1NoFail, paymentIntents: c2NoStuck, piDetail: {}, pmDetail: {} });
    const r = await paymentFailureTriageHandler({ created_gte: 1710000000, limit: 100, currency: null }, makeCtx());
    expect(r.hints.every((h) => !h.includes("systemic issue"))).toBe(true);
    expect(r.content).toContain("Failure Rate: 0.0%");
  });

  it("kills ConditionalExpression: card_declined > 50% triggers 3DS hint", async () => {
    globalThis.fetch = mockMultiUrl({ charges: c1HappyData, paymentIntents: c2HappyData, piDetail: c3HappyData, pmDetail: c4HappyData });
    const r = await paymentFailureTriageHandler({ created_gte: 1710000000, created_lte: 1710000600, limit: 100, currency: null }, makeCtx());
    expect(r.hints.some((h) => h.includes("tl_payment_3ds_diagnosis"))).toBe(true);
    expect(r.hints.some((h) => h.includes("Over 50%"))).toBe(true);
  });

  it("kills ArithmeticOperator: failure percentage correctly computed", async () => {
    globalThis.fetch = mockMultiUrl({ charges: c1HappyData, paymentIntents: c2HappyData, piDetail: c3HappyData, pmDetail: c4HappyData });
    const r = await paymentFailureTriageHandler({ created_gte: 1710000000, created_lte: 1710000600, limit: 100, currency: null }, makeCtx());
    expect(r.content).toContain("57.1%");
    expect(r.content).toContain("28.6%");
    expect(r.content).toContain("14.3%");
  });

  it("kills LogicalOperator: currency filter passed to both API calls", async () => {
    const fetchSpy = mockMultiUrl({ charges: c1HappyData, paymentIntents: c2HappyData, piDetail: c3HappyData, pmDetail: c4HappyData });
    globalThis.fetch = fetchSpy;
    await paymentFailureTriageHandler({ created_gte: 1710000000, created_lte: 1710000600, limit: 100, currency: "usd" }, makeCtx());
    const chargeCall = fetchSpy.mock.calls.find((c: unknown[]) => String(c[0]).includes("/v1/charges"));
    const piCall = fetchSpy.mock.calls.find((c: unknown[]) => String(c[0]).includes("/v1/payment_intents") && !String(c[0]).includes("/payment_intents/pi"));
    expect(String(chargeCall![0])).toContain("currency=usd");
    expect(String(piCall![0])).toContain("currency=usd");
  });

  it("kills OptionalChaining: PM card fields correctly extracted", async () => {
    globalThis.fetch = mockMultiUrl({ charges: c1HappyData, paymentIntents: c2HappyData, piDetail: c3HappyData, pmDetail: c4HappyData });
    const r = await paymentFailureTriageHandler({ created_gte: 1710000000, created_lte: 1710000600, limit: 100, currency: null }, makeCtx());
    expect(r.content).toContain("Card Brand: visa");
    expect(r.content).toContain("Card Last4: 4242");
    expect(r.content).toContain("Card Funding: credit");
    expect(r.content).toContain("Card Country: US");
    expect(r.content).toContain("Expiry: 12/2026");
  });

  it("failure code frequency CSV headers correct", async () => { globalThis.fetch = mockMultiUrl({ charges: c1HappyData, paymentIntents: c2HappyData, piDetail: c3HappyData, pmDetail: c4HappyData }); const r = await paymentFailureTriageHandler({ created_gte: 1710000000, created_lte: 1710000600, limit: 100, currency: null }, makeCtx()); expect(r.content).toContain("Failure Code"); expect(r.content).toContain("Count"); expect(r.content).toContain("Percentage"); });
  it("stuck PI by status CSV has Count column", async () => { globalThis.fetch = mockMultiUrl({ charges: c1HappyData, paymentIntents: c2HappyData, piDetail: c3HappyData, pmDetail: c4HappyData }); const r = await paymentFailureTriageHandler({ created_gte: 1710000000, created_lte: 1710000600, limit: 100, currency: null }, makeCtx()); expect(r.content).toContain("## Stuck PaymentIntents by Status"); expect(r.content).toContain("Status"); expect(r.content).toContain("Count"); });
  it("representative PI detail shows all KV fields", async () => { globalThis.fetch = mockMultiUrl({ charges: c1HappyData, paymentIntents: c2HappyData, piDetail: c3HappyData, pmDetail: c4HappyData }); const r = await paymentFailureTriageHandler({ created_gte: 1710000000, created_lte: 1710000600, limit: 100, currency: null }, makeCtx()); expect(r.content).toContain("ID: pi_1"); expect(r.content).toContain("Error Code:"); expect(r.content).toContain("Error Message:"); expect(r.content).toContain("Next Action:"); });
  it("payment method profile shows funding and country", async () => { globalThis.fetch = mockMultiUrl({ charges: c1HappyData, paymentIntents: c2HappyData, piDetail: c3HappyData, pmDetail: c4HappyData }); const r = await paymentFailureTriageHandler({ created_gte: 1710000000, created_lte: 1710000600, limit: 100, currency: null }, makeCtx()); expect(r.content).toContain("Card Funding: credit"); expect(r.content).toContain("Card Country: US"); });

  it("failure code frequency sorted DESC by count", async () => {
    globalThis.fetch = mockMultiUrl({ charges: c1HappyData, paymentIntents: c2HappyData, piDetail: c3HappyData, pmDetail: c4HappyData });
    const result = await paymentFailureTriageHandler({ created_gte: 1710000000, created_lte: 1710000600, limit: 100, currency: null }, makeCtx());
    const cardDecIdx = result.content.indexOf("57.1%");
    const insuffIdx = result.content.indexOf("28.6%");
    const expIdx = result.content.indexOf("14.3%");
    expect(cardDecIdx).toBeLessThan(insuffIdx);
    expect(insuffIdx).toBeLessThan(expIdx);
  });

  it("query params include created_lte and currency when provided", async () => {
    const fetchSpy = mockMultiUrl({ charges: c1HappyData, paymentIntents: c2HappyData, piDetail: c3HappyData, pmDetail: c4HappyData });
    globalThis.fetch = fetchSpy;
    await paymentFailureTriageHandler({ created_gte: 1710000000, created_lte: 1710000600, limit: 50, currency: "usd" }, makeCtx());
    const chargeCall = fetchSpy.mock.calls.find((c: unknown[]) => String(c[0]).includes("/v1/charges"));
    expect(chargeCall).toBeDefined();
    const chargeUrl = String(chargeCall![0]);
    expect(chargeUrl).toContain("created%5Blte%5D=1710000600");
    expect(chargeUrl).toContain("currency=usd");
    expect(chargeUrl).toContain("limit=50");
  });

  it("card >50% card_declined triggers 3DS suggestion hint", async () => {
    // Only card_declined failures
    const c1AllDeclined = { data: [
      { id: "ch_cd1", amount: 2000, currency: "usd", status: "failed", failure_code: "card_declined", failure_message: "Declined.", payment_intent: null, payment_method: "pm_1", created: 1710000000 },
      { id: "ch_cd2", amount: 3000, currency: "usd", status: "failed", failure_code: "card_declined", failure_message: "Declined.", payment_intent: null, payment_method: "pm_1", created: 1710000060 },
    ], has_more: false };
    const c2None = { data: [], has_more: false };
    globalThis.fetch = mockMultiUrl({ charges: c1AllDeclined, paymentIntents: c2None, piDetail: {}, pmDetail: {} });
    const result = await paymentFailureTriageHandler({ created_gte: 1710000000, limit: 100, currency: null }, makeCtx());
    expect(result.content).toContain("100.0%");
    expect(result.hints.some((h) => h.includes("tl_payment_3ds_diagnosis"))).toBe(true);
  });

  it("null failure_code is counted as unknown", async () => {
    const c1NullCode = { data: [
      { id: "ch_nc", amount: 2000, currency: "usd", status: "failed", failure_code: null, failure_message: null, payment_intent: null, payment_method: "pm_1", created: 1710000000 },
    ], has_more: false };
    globalThis.fetch = mockMultiUrl({ charges: c1NullCode, paymentIntents: { data: [], has_more: false }, piDetail: {}, pmDetail: {} });
    const result = await paymentFailureTriageHandler({ created_gte: 1710000000, limit: 100, currency: null }, makeCtx());
    expect(result.content).toContain("unknown");
    expect(result.content).toContain("100.0%");
  });

  it("requires_capture status is counted as stuck", async () => {
    const c1OK = { data: [{ id: "ch_ok", amount: 2000, currency: "usd", status: "succeeded", failure_code: null, failure_message: null, payment_intent: "pi_cap", payment_method: "pm_1", created: 1710000000 }], has_more: false };
    const c2Capture = { data: [{ id: "pi_cap", status: "requires_capture", amount: 2000, currency: "usd", payment_method: "pm_1", last_payment_error: null, created: 1710000000 }], has_more: false };
    globalThis.fetch = mockMultiUrl({ charges: c1OK, paymentIntents: c2Capture, piDetail: { id: "pi_cap", status: "requires_capture", amount: 2000, currency: "usd", payment_method: "pm_1", last_payment_error: null, next_action: null, created: 1710000000, metadata: {} }, pmDetail: c4HappyData });
    const result = await paymentFailureTriageHandler({ created_gte: 1710000000, limit: 100, currency: null }, makeCtx());
    expect(result.content).toContain("Stuck PaymentIntents: 1");
    expect(result.content).toContain("requires_capture");
  });

  it("PM card fields fall back to null when card missing", async () => {
    const c1 = { data: [{ id: "ch_x", amount: 2000, currency: "usd", status: "failed", failure_code: "card_declined", failure_message: "Declined.", payment_intent: "pi_x", payment_method: "pm_nocard", created: 1710000000 }], has_more: false };
    const c2 = { data: [{ id: "pi_x", status: "requires_payment_method", amount: 2000, currency: "usd", payment_method: "pm_nocard", last_payment_error: { code: "card_declined", message: "Declined.", type: "card_error" }, created: 1710000000 }], has_more: false };
    const pmNoCard = { id: "pm_nocard", type: "sepa_debit", card: null, customer: "cus_abc", livemode: true, created: 1709000000 };
    globalThis.fetch = mockMultiUrl({ charges: c1, paymentIntents: c2, piDetail: { id: "pi_x", status: "requires_payment_method", amount: 2000, currency: "usd", payment_method: "pm_nocard", last_payment_error: { code: "card_declined", message: "Declined.", type: "card_error", decline_code: null, charge: "ch_x" }, next_action: null, created: 1710000000, metadata: {} }, pmDetail: pmNoCard });
    const result = await paymentFailureTriageHandler({ created_gte: 1710000000, limit: 100, currency: null }, makeCtx());
    expect(result.content).toContain("Card Brand: N/A");
    expect(result.content).toContain("Card Last4: N/A");
    expect(result.content).toContain("Card Funding: N/A");
    expect(result.content).toContain("Card Country: N/A");
    expect(result.content).toContain("Expiry: N/A");
  });

  it("failure rate 0% when no failed charges", async () => {
    const c1NoFail = { data: [{ id: "ch_ok", amount: 2000, currency: "usd", status: "succeeded", failure_code: null, failure_message: null, payment_intent: "pi_ok", payment_method: "pm_1", created: 1710000000 }], has_more: false };
    const c2NoStuck = { data: [{ id: "pi_ok", status: "succeeded", amount: 2000, currency: "usd", payment_method: "pm_1", last_payment_error: null, created: 1710000000 }], has_more: false };
    globalThis.fetch = mockMultiUrl({ charges: c1NoFail, paymentIntents: c2NoStuck, piDetail: {}, pmDetail: {} });
    const result = await paymentFailureTriageHandler({ created_gte: 1710000000, limit: 100, currency: null }, makeCtx());
    expect(result.content).toContain("Failure Rate: 0.0%");
  });
});
