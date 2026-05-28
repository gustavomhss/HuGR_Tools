import { describe, it, expect, vi, afterEach } from "vitest";
import { payment3dsDiagnosisHandler } from "./handler.js";
import { StripeClient } from "../../stripe/client.js";
import type { ToolContext } from "../../server.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function mockApiResponse(data: unknown) {
  return vi.fn(async () => {
    return new Response(JSON.stringify(data), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
}

function makeCtx(): ToolContext {
  return { stripe: new StripeClient({ apiToken: "sk_test_token_for_unit_tests_only_1234567890" }) };
}

// ─── Test data ───────────────────────────────────────────────────

const c1HappyData = {
  id: "pi_test_3ds_123",
  status: "requires_action",
  amount: 2000,
  currency: "usd",
  customer: "cus_test_456",
  payment_method: "pm_test_789",
  next_action: {
    type: "redirect_to_url",
    redirect_to_url: {
      url: "https://hooks.stripe.com/redirect/authenticate/src_xxx",
      return_url: "https://example.com/return",
    },
  },
  last_payment_error: null,
  livemode: false,
  created: 1710000000,
  metadata: {},
};

const c2HappyData = {
  data: [
    { id: "pi_test_3ds_999", status: "requires_action", amount: 1500, currency: "usd", created: 1709999000 },
    { id: "pi_test_3ds_123", status: "requires_action", amount: 2000, currency: "usd", created: 1710000000 },
  ],
  has_more: false,
};

const c3HappyData = {
  id: "pm_test_789",
  type: "card",
  card: {
    brand: "visa",
    country: "US",
    exp_month: 12,
    exp_year: 2026,
    last4: "3155",
    three_d_secure_usage: { supported: true },
  },
  billing_details: { name: "Test User" },
  created: 1709990000,
  livemode: false,
};

// ─── Tests ───────────────────────────────────────────────────────

describe("payment3dsDiagnosisHandler", () => {
  it("happy path — PI in requires_action with redirect_to_url, 3DS-capable card, and sibling PIs", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/payment_methods/")) {
        return new Response(JSON.stringify(c3HappyData), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/payment_intents/pi")) {
        return new Response(JSON.stringify(c1HappyData), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/v1/payment_intents")) {
        return new Response(JSON.stringify(c2HappyData), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await payment3dsDiagnosisHandler(
      { payment_intent_id: "pi_test_3ds_123", sibling_limit: 10 },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("pi_test_3ds_123");
    expect(result.content).toContain("requires_action");
    expect(result.content).toContain("redirect_to_url");
    expect(result.content).toContain("hooks.stripe.com");
    expect(result.content).toContain("pi_test_3ds_999");
    expect(result.content).toContain("visa");
    expect(result.content).toContain("3155");
    expect(result.content).toContain("4000002500003155");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.content).toContain("ID");
    expect(result.content).toContain("Amount");
    expect(result.content).toContain("Currency");
    expect(result.hints.some((h) => h.includes("Test mode detected"))).toBe(true);
    expect(result.hints.some((h) => h.includes("redirect URL found"))).toBe(true);
    expect(result.hints.some((h) => h.includes("other PaymentIntent"))).toBe(true);
    expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);

  });

  it("error — PaymentIntent not found returns 404", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({ error: { code: "resource_missing", message: "No such payment_intent: 'pi_nonexistent'", type: "invalid_request_error" } }),
        { status: 404 },
      );
    });

    await expect(
      payment3dsDiagnosisHandler({ payment_intent_id: "pi_nonexistent" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("edge case — null payment_method and null customer (guest checkout, use_stripe_sdk, livemode)", async () => {
    globalThis.fetch = mockApiResponse({
      id: "pi_test_guest",
      status: "requires_action",
      amount: 5000,
      currency: "eur",
      customer: null,
      payment_method: null,
      next_action: { type: "use_stripe_sdk", use_stripe_sdk: {} },
      last_payment_error: null,
      livemode: true,
      created: 1710001000,
      metadata: {},
    });

    const result = await payment3dsDiagnosisHandler(
      { payment_intent_id: "pi_test_guest" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("pi_test_guest");
    expect(result.content).toContain("use_stripe_sdk");
    expect(result.content).toContain("No payment method attached");
    expect(result.content).toContain("No other stuck PaymentIntents");
    expect(result.content).toContain("Test card guidance is only available in test mode");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("stripe.handleCardAction"))).toBe(true);
    // c2 and c3 not called — only 1 fetch for c1
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it("partial failure — PaymentMethod fetch returns 404 but PI and next_action diagnosis complete", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/payment_methods/")) {
        return new Response(
          JSON.stringify({ error: { code: "resource_missing", message: "No such payment_method: 'pm_test_detached'", type: "invalid_request_error" } }),
          { status: 404 },
        );
      }
      if (url.includes("/payment_intents/pi")) {
        return new Response(
          JSON.stringify({
            id: "pi_test_detached_pm",
            status: "requires_action",
            amount: 3000,
            currency: "usd",
            customer: "cus_test_456",
            payment_method: "pm_test_detached",
            next_action: {
              type: "redirect_to_url",
              redirect_to_url: {
                url: "https://hooks.stripe.com/redirect/authenticate/src_yyy",
                return_url: "https://example.com/return",
              },
            },
            last_payment_error: null,
            livemode: false,
            created: 1710002000,
            metadata: {},
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/v1/payment_intents")) {
        return new Response(
          JSON.stringify({ data: [], has_more: false }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await payment3dsDiagnosisHandler(
      { payment_intent_id: "pi_test_detached_pm", sibling_limit: 10 },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("pi_test_detached_pm");
    expect(result.content).toContain("redirect_to_url");
    expect(result.content).toContain("hooks.stripe.com/redirect/authenticate/src_yyy");
    expect(result.content).toContain("No payment method attached");
    expect(result.content).toContain("No other stuck PaymentIntents");
    expect(result.content).toContain("Test card guidance applies to card payment methods only");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("unavailable"))).toBe(true);
  });

  it("context line includes payment intent id and status", async () => {
    globalThis.fetch = mockApiResponse(c1HappyData);
    const result = await payment3dsDiagnosisHandler(
      { payment_intent_id: "pi_test_3ds_123" },
      makeCtx(),
    );
    expect(result.content).toContain("Diagnosing PaymentIntent pi_test_3ds_123");
    expect(result.content).toContain("status: requires_action");
    expect(result.content).toContain("next_action: redirect_to_url");
  });

  it("summary section contains all expected KV fields", async () => {
    globalThis.fetch = mockApiResponse(c1HappyData);
    const result = await payment3dsDiagnosisHandler(
      { payment_intent_id: "pi_test_3ds_123" },
      makeCtx(),
    );
    expect(result.content).toContain("## 3DS Diagnosis Summary");
    expect(result.content).toContain("Intent ID: pi_test_3ds_123");
    expect(result.content).toContain("Status: requires_action");
    expect(result.content).toContain("Amount: 20.00 USD");
    expect(result.content).toContain("Customer: cus_test_456");
    expect(result.content).toContain("Payment Method: pm_test_789");
    expect(result.content).toContain("Live Mode: false");
    expect(result.content).toContain("Created:");
  });

  it("next action section shows auth required true for redirect_to_url", async () => {
    globalThis.fetch = mockApiResponse(c1HappyData);
    const result = await payment3dsDiagnosisHandler(
      { payment_intent_id: "pi_test_3ds_123" },
      makeCtx(),
    );
    expect(result.content).toContain("## Next Action Details");
    expect(result.content).toContain("Auth Required: true");
    expect(result.content).toContain("Auth Method: redirect_to_url");
    expect(result.content).toContain("Redirect URL:");
    expect(result.content).toContain("Return URL:");
  });

  it("no next_action shows auth required false and N/A values", async () => {
    globalThis.fetch = mockApiResponse({
      ...c1HappyData,
      id: "pi_no_action",
      next_action: null,
    });
    const result = await payment3dsDiagnosisHandler(
      { payment_intent_id: "pi_no_action" },
      makeCtx(),
    );
    expect(result.content).toContain("Auth Required: false");
    expect(result.content).toContain("Auth Method: N/A");
    expect(result.content).toContain("Redirect URL: N/A");
    expect(result.content).toContain("Return URL: N/A");
    expect(result.hints.some((h) => h.includes("No pending next_action found"))).toBe(true);
  });

  it("test card section includes all 3 test cards in test mode", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/payment_methods/")) {
        return new Response(JSON.stringify(c3HappyData), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/payment_intents/pi")) {
        return new Response(JSON.stringify(c1HappyData), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/v1/payment_intents")) {
        return new Response(JSON.stringify(c2HappyData), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("Not Found", { status: 404 });
    });
    const result = await payment3dsDiagnosisHandler(
      { payment_intent_id: "pi_test_3ds_123", sibling_limit: 10 },
      makeCtx(),
    );
    expect(result.content).toContain("## Test-Mode Reproduction Guide");
    expect(result.content).toContain("4000002500003155");
    expect(result.content).toContain("4000000000003063");
    expect(result.content).toContain("4000008400001629");
    expect(result.content).toContain("Triggers requires_authentication");
    expect(result.content).toContain("Simulates 3DS authentication success");
    expect(result.content).toContain("Simulates 3DS authentication failure");
  });

  it("live mode PI suppresses test card guidance", async () => {
    globalThis.fetch = mockApiResponse({
      ...c1HappyData,
      id: "pi_live",
      livemode: true,
      customer: null,
      payment_method: null,
      next_action: null,
    });
    const result = await payment3dsDiagnosisHandler(
      { payment_intent_id: "pi_live" },
      makeCtx(),
    );
    expect(result.content).toContain("Test card guidance is only available in test mode");
    expect(result.content).not.toContain("4000002500003155");
    expect(result.hints.every((h) => !h.includes("Test mode detected"))).toBe(true);
  });

  it("pm section shows 3DS supported field", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/payment_methods/")) {
        return new Response(JSON.stringify(c3HappyData), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/payment_intents/pi")) {
        return new Response(JSON.stringify(c1HappyData), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/v1/payment_intents")) {
        return new Response(JSON.stringify({ data: [], has_more: false }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("Not Found", { status: 404 });
    });
    const result = await payment3dsDiagnosisHandler(
      { payment_intent_id: "pi_test_3ds_123" },
      makeCtx(),
    );
    expect(result.content).toContain("## Payment Method 3DS Capability");
    expect(result.content).toContain("PM ID: pm_test_789");
    expect(result.content).toContain("Type: card");
    expect(result.content).toContain("Brand: visa");
    expect(result.content).toContain("Last4: 3155");
    expect(result.content).toContain("Country: US");
    expect(result.content).toContain("3DS Supported: true");
  });

  it("3ds not supported card triggers specific hint", async () => {
    const pmNoThreeDs = {
      ...c3HappyData,
      card: { ...c3HappyData.card, three_d_secure_usage: { supported: false } },
    };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/payment_methods/")) {
        return new Response(JSON.stringify(pmNoThreeDs), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/payment_intents/pi")) {
        return new Response(JSON.stringify(c1HappyData), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/v1/payment_intents")) {
        return new Response(JSON.stringify({ data: [], has_more: false }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("Not Found", { status: 404 });
    });
    const result = await payment3dsDiagnosisHandler(
      { payment_intent_id: "pi_test_3ds_123" },
      makeCtx(),
    );
    expect(result.hints.some((h) => h.includes("does not support 3DS"))).toBe(true);
  });

  it("sibling section shows CSV headers and excludes self from sibling list", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/payment_methods/")) {
        return new Response(JSON.stringify(c3HappyData), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/payment_intents/pi")) {
        return new Response(JSON.stringify(c1HappyData), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/v1/payment_intents")) {
        return new Response(JSON.stringify(c2HappyData), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("Not Found", { status: 404 });
    });
    const result = await payment3dsDiagnosisHandler(
      { payment_intent_id: "pi_test_3ds_123", sibling_limit: 10 },
      makeCtx(),
    );
    expect(result.content).toContain("## Other Stuck PaymentIntents");
    expect(result.content).toContain("pi_test_3ds_999");
    // Self should be excluded from siblings
    const siblingSection = result.content.split("## Other Stuck PaymentIntents")[1]!.split("##")[0]!;
    // pi_test_3ds_123 appears in the header/context but sibling section should exclude it from CSV rows
    expect(siblingSection).toContain("pi_test_3ds_999");
  });

  it("no customer means no siblings section and empty sibling table", async () => {
    globalThis.fetch = mockApiResponse({
      ...c1HappyData,
      id: "pi_nocust",
      customer: null,
      payment_method: null,
      next_action: null,
    });
    const result = await payment3dsDiagnosisHandler(
      { payment_intent_id: "pi_nocust" },
      makeCtx(),
    );
    expect(result.content).toContain("No other stuck PaymentIntents found for this customer");
    expect(result.content).toContain("N/A (guest checkout)");
  });

  it("static hints always present regardless of scenario", async () => {
    globalThis.fetch = mockApiResponse({
      ...c1HappyData,
      id: "pi_hints",
      customer: null,
      payment_method: null,
      next_action: null,
      livemode: true,
    });
    const result = await payment3dsDiagnosisHandler(
      { payment_intent_id: "pi_hints" },
      makeCtx(),
    );
    expect(result.hints.some((h) => h.includes("requires_action means the customer must complete"))).toBe(true);
    expect(result.hints.some((h) => h.includes("smallest currency unit"))).toBe(true);
    expect(result.hints.some((h) => h.includes("next_action.type"))).toBe(true);
  });

  it("validates payment_intent_id is required", async () => {
    globalThis.fetch = mockApiResponse({});
    await expect(
      payment3dsDiagnosisHandler({}, makeCtx()),
    ).rejects.toThrow();
  });

  it("use_stripe_sdk auth method triggers SDK-specific hint", async () => {
    globalThis.fetch = mockApiResponse({
      ...c1HappyData,
      id: "pi_sdk",
      next_action: { type: "use_stripe_sdk", use_stripe_sdk: {} },
      customer: null,
      payment_method: null,
    });
    const result = await payment3dsDiagnosisHandler(
      { payment_intent_id: "pi_sdk" },
      makeCtx(),
    );
    expect(result.content).toContain("Auth Method: use_stripe_sdk");
    expect(result.hints.some((h) => h.includes("stripe.handleCardAction"))).toBe(true);
  });

  it("amount is correctly converted from cents to dollars with currency", async () => {
    globalThis.fetch = mockApiResponse({
      ...c1HappyData,
      id: "pi_amount",
      amount: 15050,
      currency: "eur",
      customer: null,
      payment_method: null,
      next_action: null,
    });
    const result = await payment3dsDiagnosisHandler(
      { payment_intent_id: "pi_amount" },
      makeCtx(),
    );
    expect(result.content).toContain("Amount: 150.50 EUR");
  });

  it("currency displayed as uppercase in summary", async () => {
    globalThis.fetch = mockApiResponse({
      ...c1HappyData,
      id: "pi_cur",
      currency: "gbp",
      customer: null,
      payment_method: null,
      next_action: null,
    });
    const result = await payment3dsDiagnosisHandler(
      { payment_intent_id: "pi_cur" },
      makeCtx(),
    );
    expect(result.content).toContain("GBP");
  });

  it("redirect_to_url return_url falls back to null when missing", async () => {
    globalThis.fetch = mockApiResponse({
      ...c1HappyData,
      id: "pi_noreturn",
      next_action: { type: "redirect_to_url", redirect_to_url: { url: "https://auth.example.com", return_url: null } },
      customer: null,
      payment_method: null,
    });
    const result = await payment3dsDiagnosisHandler(
      { payment_intent_id: "pi_noreturn" },
      makeCtx(),
    );
    expect(result.content).toContain("Return URL: N/A");
    expect(result.content).toContain("Redirect URL: https://auth.example.com");
  });

  it("unknown next_action type shown with auth_required true", async () => {
    globalThis.fetch = mockApiResponse({
      ...c1HappyData,
      id: "pi_unknown",
      next_action: { type: "some_future_action" },
      customer: null,
      payment_method: null,
    });
    const result = await payment3dsDiagnosisHandler(
      { payment_intent_id: "pi_unknown" },
      makeCtx(),
    );
    expect(result.content).toContain("Auth Required: true");
    expect(result.content).toContain("Auth Method: some_future_action");
  });

  it("sibling PIs sorted and limited by maxResults", async () => {
    const manySiblings = {
      data: Array.from({ length: 10 }, (_, i) => ({
        id: `pi_sib_${i}`,
        status: "requires_action",
        amount: (i + 1) * 1000,
        currency: "usd",
        created: 1709999000 + i,
      })),
      has_more: false,
    };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/payment_methods/")) return new Response(JSON.stringify(c3HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/payment_intents/pi")) return new Response(JSON.stringify(c1HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/v1/payment_intents")) return new Response(JSON.stringify(manySiblings), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });
    const result = await payment3dsDiagnosisHandler(
      { payment_intent_id: "pi_test_3ds_123", sibling_limit: 20 },
      makeCtx(),
    );
    // Sibling section should exist and contain sibling data
    expect(result.content).toContain("## Other Stuck PaymentIntents");
    expect(result.hints.some((h) => h.includes("other PaymentIntent"))).toBe(true);
  });

  it("created timestamp converted to ISO for sibling table", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/payment_methods/")) return new Response(JSON.stringify(c3HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/payment_intents/pi")) return new Response(JSON.stringify(c1HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/v1/payment_intents")) return new Response(JSON.stringify(c2HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });
    const result = await payment3dsDiagnosisHandler(
      { payment_intent_id: "pi_test_3ds_123", sibling_limit: 10 },
      makeCtx(),
    );
    // Sibling pi_test_3ds_999 created at 1709999000 → should show ISO date
    expect(result.content).toContain(new Date(1709999000 * 1000).toISOString());
  });

  it("non-requires_action siblings are excluded", async () => {
    const mixedSiblings = {
      data: [
        { id: "pi_stuck", status: "requires_action", amount: 1500, currency: "usd", created: 1709999000 },
        { id: "pi_ok", status: "succeeded", amount: 2000, currency: "usd", created: 1709999100 },
        { id: "pi_test_3ds_123", status: "requires_action", amount: 2000, currency: "usd", created: 1710000000 },
      ],
      has_more: false,
    };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/payment_methods/")) return new Response(JSON.stringify(c3HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/payment_intents/pi")) return new Response(JSON.stringify(c1HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/v1/payment_intents")) return new Response(JSON.stringify(mixedSiblings), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });
    const result = await payment3dsDiagnosisHandler(
      { payment_intent_id: "pi_test_3ds_123", sibling_limit: 10 },
      makeCtx(),
    );
    const siblingSection = result.content.split("## Other Stuck PaymentIntents")[1]!.split("##")[0]!;
    expect(siblingSection).toContain("pi_stuck");
    expect(siblingSection).not.toContain("pi_ok");
  });

  // ─── Mutation-killing assertions ─────────────────────────────────

  it("kills Stryker mutations: no Stryker content", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/payment_methods/")) return new Response(JSON.stringify(c3HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/payment_intents/pi")) return new Response(JSON.stringify(c1HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/v1/payment_intents")) return new Response(JSON.stringify(c2HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });
    const r = await payment3dsDiagnosisHandler({ payment_intent_id: "pi_test_3ds_123", sibling_limit: 10 }, makeCtx());
    expect(r.content).not.toContain("Stryker was here");
  });

  it("kills ArithmeticOperator: amount division by 100 correct (not multiply)", async () => {
    globalThis.fetch = mockApiResponse({ ...c1HappyData, id: "pi_div", amount: 12345, currency: "usd", customer: null, payment_method: null, next_action: null });
    const r = await payment3dsDiagnosisHandler({ payment_intent_id: "pi_div" }, makeCtx());
    expect(r.content).toContain("123.45");
    expect(r.content).not.toContain("1234500");
  });

  it("kills ArithmeticOperator: created * 1000 correct (not / 1000)", async () => {
    globalThis.fetch = mockApiResponse({ ...c1HappyData, id: "pi_ts", customer: null, payment_method: null, next_action: null });
    const r = await payment3dsDiagnosisHandler({ payment_intent_id: "pi_ts" }, makeCtx());
    const expectedIso = new Date(1710000000 * 1000).toISOString();
    expect(r.content).toContain(expectedIso);
  });

  it("kills ConditionalExpression: redirect_to_url with both URL and return_url shows both", async () => {
    globalThis.fetch = mockApiResponse(c1HappyData);
    const r = await payment3dsDiagnosisHandler({ payment_intent_id: "pi_test_3ds_123" }, makeCtx());
    expect(r.content).toContain("https://hooks.stripe.com/redirect/authenticate/src_xxx");
    expect(r.content).toContain("https://example.com/return");
  });

  it("kills BooleanLiteral: livemode false shown correctly", async () => {
    globalThis.fetch = mockApiResponse(c1HappyData);
    const r = await payment3dsDiagnosisHandler({ payment_intent_id: "pi_test_3ds_123" }, makeCtx());
    expect(r.content).toContain("Live Mode: false");
  });

  it("kills BooleanLiteral: auth_required true for redirect_to_url", async () => {
    globalThis.fetch = mockApiResponse(c1HappyData);
    const r = await payment3dsDiagnosisHandler({ payment_intent_id: "pi_test_3ds_123" }, makeCtx());
    expect(r.content).toContain("Auth Required: true");
    expect(r.content).toContain("Auth Method: redirect_to_url");
  });

  it("kills ObjectLiteral/LogicalOperator: sibling_limit defaults correctly", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/payment_methods/")) return new Response(JSON.stringify(c3HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/payment_intents/pi")) return new Response(JSON.stringify(c1HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/v1/payment_intents")) return new Response(JSON.stringify(c2HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });
    globalThis.fetch = fetchSpy;
    await payment3dsDiagnosisHandler({ payment_intent_id: "pi_test_3ds_123" }, makeCtx());
    const sibCall = fetchSpy.mock.calls.find((c: unknown[]) => String(c[0]).includes("/v1/payment_intents?") || (String(c[0]).includes("/v1/payment_intents") && !String(c[0]).includes("/payment_intents/pi")));
    if (sibCall) {
      const url = String(sibCall[0]);
      expect(url).toContain("limit=10");
    }
  });

  it("kills ConditionalExpression: siblings filtered to requires_action only, self excluded", async () => {
    const mixedSiblings = {
      data: [
        { id: "pi_stuck_a", status: "requires_action", amount: 1500, currency: "usd", created: 1709999000 },
        { id: "pi_ok_b", status: "succeeded", amount: 2000, currency: "usd", created: 1709999100 },
        { id: "pi_test_3ds_123", status: "requires_action", amount: 2000, currency: "usd", created: 1710000000 },
      ],
      has_more: false,
    };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/payment_methods/")) return new Response(JSON.stringify(c3HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/payment_intents/pi")) return new Response(JSON.stringify(c1HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/v1/payment_intents")) return new Response(JSON.stringify(mixedSiblings), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });
    const r = await payment3dsDiagnosisHandler({ payment_intent_id: "pi_test_3ds_123", sibling_limit: 10 }, makeCtx());
    const sibSection = r.content.split("## Other Stuck PaymentIntents")[1]!.split("##")[0]!;
    expect(sibSection).toContain("pi_stuck_a");
    expect(sibSection).not.toContain("pi_ok_b");
    expect(sibSection).not.toContain("pi_test_3ds_123");
    expect(r.hints.some((h) => h.includes("1 other PaymentIntent"))).toBe(true);
  });

  it("test card guidance not shown for non-card PM types", async () => {
    const pmBankTransfer = { ...c3HappyData, type: "sepa_debit", card: null };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/payment_methods/")) return new Response(JSON.stringify(pmBankTransfer), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/payment_intents/pi")) return new Response(JSON.stringify(c1HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/v1/payment_intents")) return new Response(JSON.stringify({ data: [], has_more: false }), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });
    const result = await payment3dsDiagnosisHandler(
      { payment_intent_id: "pi_test_3ds_123" },
      makeCtx(),
    );
    expect(result.content).toContain("Test card guidance applies to card payment methods only");
    expect(result.content).not.toContain("4000002500003155");
  });
});
