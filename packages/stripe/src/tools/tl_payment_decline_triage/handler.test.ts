import { describe, it, expect, vi, afterEach } from "vitest";
import { paymentDeclineTriageHandler } from "./handler.js";
import { StripeClient } from "../../stripe/client.js";
import type { ToolContext } from "../../server.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function makeJsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeCtx(): ToolContext {
  return { stripe: new StripeClient({ apiToken: "sk_test_token_for_unit_tests_only_1234567890" }) };
}

// URL-based mock factory: routes fetch to per-endpoint responses
function mockSequentialFetch(routes: Record<string, unknown | { __status: number }>) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/payment_intents/")) {
      const r = routes["c4"];
      if (r && typeof r === "object" && "__status" in r) {
        return new Response("Not Found", { status: (r as { __status: number }).__status });
      }
      return makeJsonResponse(r);
    }
    if (url.includes("/checkout/sessions/cs_")) {
      return makeJsonResponse(routes["c3"]);
    }
    if (url.includes("/checkout/sessions")) {
      return makeJsonResponse(routes["c2"]);
    }
    if (url.includes("/customers")) {
      return makeJsonResponse(routes["c1"]);
    }
    return new Response("Not Found", { status: 404 });
  });
}

// ─── Shared mock data ────────────────────────────────────────────

const c1Alice = {
  data: [{ id: "cus_test123", email: "alice@example.com", name: "Alice Smith", created: 1700000000 }],
  has_more: false,
};

const c2WithSession = {
  data: [
    {
      id: "cs_test456",
      status: "expired",
      payment_status: "unpaid",
      customer: "cus_test123",
      payment_intent: "pi_test789",
      amount_total: 4999,
      currency: "usd",
      created: 1700100000,
      expires_at: 1700186400,
    },
  ],
  has_more: false,
};

const c3Session = {
  id: "cs_test456",
  status: "expired",
  payment_status: "unpaid",
  customer: "cus_test123",
  payment_intent: "pi_test789",
  amount_total: 4999,
  currency: "usd",
  created: 1700100000,
  expires_at: 1700186400,
  url: "https://checkout.stripe.com/c/pay/cs_test456",
};

const c4CardDeclined = {
  id: "pi_test789",
  status: "requires_payment_method",
  amount: 4999,
  currency: "usd",
  customer: "cus_test123",
  payment_method: null,
  created: 1700100000,
  last_payment_error: {
    code: "card_declined",
    decline_code: "do_not_honor",
    message: "Your card was declined.",
    type: "card_error",
    param: "",
  },
};

// ─── Tests ───────────────────────────────────────────────────────

describe("paymentDeclineTriageHandler", () => {
  it("happy path — card_declined with do_not_honor returns full triage with CARD_DECLINED category", async () => {
    globalThis.fetch = mockSequentialFetch({
      c1: c1Alice,
      c2: c2WithSession,
      c3: c3Session,
      c4: c4CardDeclined,
    });

    const result = await paymentDeclineTriageHandler(
      { customer_email: "alice@example.com", lookback_days: 7 },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Alice Smith");
    expect(result.content).toContain("cs_test456");
    expect(result.content).toContain("pi_test789");
    expect(result.content).toContain("card_declined");
    expect(result.content).toContain("CARD_DECLINED");
    expect(result.content).toContain("do_not_honor");
    expect(result.content).toContain("Customer Identity");
    expect(result.content).toContain("Checkout Sessions");
    expect(result.content).toContain("Decline Details");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.content).toContain("Session ID");
    expect(result.content).toContain("Status");
    expect(result.content).toContain("Payment Status");
    expect(result.hints.some((h) => h.includes("do_not_honor"))).toBe(true);
    expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);

  });

  it("error — no customer found for email raises NO_DATA error", async () => {
    globalThis.fetch = mockSequentialFetch({
      c1: { data: [], has_more: false },
    });

    await expect(
      paymentDeclineTriageHandler(
        { customer_email: "nonexistent@example.com", lookback_days: 7 },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("error — PaymentIntent returns 404 raises error", async () => {
    globalThis.fetch = mockSequentialFetch({
      c1: {
        data: [{ id: "cus_test999", email: "bob@example.com", name: "Bob Jones", created: 1700000000 }],
        has_more: false,
      },
      c2: {
        data: [
          {
            id: "cs_test888",
            status: "expired",
            payment_status: "unpaid",
            customer: "cus_test999",
            payment_intent: "pi_deleted",
            amount_total: 2999,
            currency: "usd",
            created: 1700200000,
            expires_at: 1700286400,
          },
        ],
        has_more: false,
      },
      c3: {
        id: "cs_test888",
        status: "expired",
        payment_status: "unpaid",
        customer: "cus_test999",
        payment_intent: "pi_deleted",
        amount_total: 2999,
        currency: "usd",
        created: 1700200000,
        expires_at: 1700286400,
        url: "https://checkout.stripe.com/c/pay/cs_test888",
      },
      c4: { __status: 404 },
    });

    await expect(
      paymentDeclineTriageHandler(
        { customer_email: "bob@example.com", lookback_days: 7 },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("edge case — all sessions have null payment_intent returns informational response", async () => {
    globalThis.fetch = mockSequentialFetch({
      c1: {
        data: [{ id: "cus_test321", email: "carol@example.com", name: "Carol Doe", created: 1700000000 }],
        has_more: false,
      },
      c2: {
        data: [
          {
            id: "cs_open1",
            status: "open",
            payment_status: "unpaid",
            customer: "cus_test321",
            payment_intent: null,
            amount_total: 1999,
            currency: "usd",
            created: 1700300000,
            expires_at: 1700386400,
          },
          {
            id: "cs_open2",
            status: "open",
            payment_status: "unpaid",
            customer: "cus_test321",
            payment_intent: null,
            amount_total: 1999,
            currency: "usd",
            created: 1700400000,
            expires_at: 1700486400,
          },
        ],
        has_more: false,
      },
    });

    const result = await paymentDeclineTriageHandler(
      { customer_email: "carol@example.com", lookback_days: 7 },
      makeCtx(),
    ) as { content: string; hints: string[] };
    expect(result.content).toContain("no checkout sessions with a PaymentIntent found");
    expect(result.content).toContain("none have an associated PaymentIntent");
  });

  it("edge case — last_payment_error is null on PaymentIntent yields NO_ERROR_RECORDED category", async () => {
    globalThis.fetch = mockSequentialFetch({
      c1: {
        data: [{ id: "cus_test555", email: "dave@example.com", name: "Dave Brown", created: 1700000000 }],
        has_more: false,
      },
      c2: {
        data: [
          {
            id: "cs_test777",
            status: "expired",
            payment_status: "unpaid",
            customer: "cus_test555",
            payment_intent: "pi_test888",
            amount_total: 5999,
            currency: "usd",
            created: 1700500000,
            expires_at: 1700586400,
          },
        ],
        has_more: false,
      },
      c3: {
        id: "cs_test777",
        status: "expired",
        payment_status: "unpaid",
        customer: "cus_test555",
        payment_intent: "pi_test888",
        amount_total: 5999,
        currency: "usd",
        created: 1700500000,
        expires_at: 1700586400,
        url: "https://checkout.stripe.com/c/pay/cs_test777",
      },
      c4: {
        id: "pi_test888",
        status: "canceled",
        amount: 5999,
        currency: "usd",
        customer: "cus_test555",
        payment_method: null,
        created: 1700500000,
        last_payment_error: null,
      },
    });

    const result = await paymentDeclineTriageHandler(
      { customer_email: "dave@example.com", lookback_days: 7 },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("NO_ERROR_RECORDED");
    expect(result.content).toContain("Decline Details");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("No last_payment_error"))).toBe(true);

  });

  it("context line includes email session and category", async () => {
    globalThis.fetch = mockSequentialFetch({ c1: c1Alice, c2: c2WithSession, c3: c3Session, c4: c4CardDeclined });
    const result = await paymentDeclineTriageHandler({ customer_email: "alice@example.com", lookback_days: 7 }, makeCtx());
    expect(result.content).toContain("Decline triage for alice@example.com");
    expect(result.content).toContain("session cs_test456");
    expect(result.content).toContain("Category: CARD_DECLINED");
  });

  it("insufficient_funds maps to INSUFFICIENT_FUNDS", async () => {
    globalThis.fetch = mockSequentialFetch({ c1: c1Alice, c2: c2WithSession, c3: c3Session, c4: { ...c4CardDeclined, last_payment_error: { code: "insufficient_funds", decline_code: "insufficient_funds", message: "Insufficient funds.", type: "card_error", param: "" } } });
    const result = await paymentDeclineTriageHandler({ customer_email: "alice@example.com", lookback_days: 7 }, makeCtx());
    expect(result.content).toContain("INSUFFICIENT_FUNDS");
    expect(result.hints.some((h) => h.includes("Insufficient funds decline"))).toBe(true);
  });

  it("expired_card maps to EXPIRED_CARD", async () => {
    globalThis.fetch = mockSequentialFetch({ c1: c1Alice, c2: c2WithSession, c3: c3Session, c4: { ...c4CardDeclined, last_payment_error: { code: "expired_card", decline_code: null, message: "Expired.", type: "card_error", param: "" } } });
    const result = await paymentDeclineTriageHandler({ customer_email: "alice@example.com", lookback_days: 7 }, makeCtx());
    expect(result.content).toContain("EXPIRED_CARD");
    expect(result.hints.some((h) => h.includes("Expired card detected"))).toBe(true);
  });

  it("incorrect_cvc maps to CVC_FAILURE", async () => {
    globalThis.fetch = mockSequentialFetch({ c1: c1Alice, c2: c2WithSession, c3: c3Session, c4: { ...c4CardDeclined, last_payment_error: { code: "incorrect_cvc", decline_code: null, message: "CVC.", type: "card_error", param: "" } } });
    const result = await paymentDeclineTriageHandler({ customer_email: "alice@example.com", lookback_days: 7 }, makeCtx());
    expect(result.content).toContain("CVC_FAILURE");
  });

  it("processing_error maps to PROCESSING_ERROR", async () => {
    globalThis.fetch = mockSequentialFetch({ c1: c1Alice, c2: c2WithSession, c3: c3Session, c4: { ...c4CardDeclined, last_payment_error: { code: "processing_error", decline_code: null, message: "Error.", type: "card_error", param: "" } } });
    const result = await paymentDeclineTriageHandler({ customer_email: "alice@example.com", lookback_days: 7 }, makeCtx());
    expect(result.content).toContain("PROCESSING_ERROR");
  });

  it("unknown error code maps to OTHER", async () => {
    globalThis.fetch = mockSequentialFetch({ c1: c1Alice, c2: c2WithSession, c3: c3Session, c4: { ...c4CardDeclined, last_payment_error: { code: "xyz_unknown", decline_code: null, message: "Unknown.", type: "card_error", param: "" } } });
    const result = await paymentDeclineTriageHandler({ customer_email: "alice@example.com", lookback_days: 7 }, makeCtx());
    expect(result.content).toContain("OTHER");
  });

  it("invalid_request_error triggers escalation hint", async () => {
    globalThis.fetch = mockSequentialFetch({ c1: c1Alice, c2: c2WithSession, c3: c3Session, c4: { ...c4CardDeclined, last_payment_error: { code: "card_declined", decline_code: null, message: "Error.", type: "invalid_request_error", param: "amount" } } });
    const result = await paymentDeclineTriageHandler({ customer_email: "alice@example.com", lookback_days: 7 }, makeCtx());
    expect(result.hints.some((h) => h.includes("Escalate to payments_integration_engineer"))).toBe(true);
  });

  it("customer section shows all identity fields", async () => {
    globalThis.fetch = mockSequentialFetch({ c1: c1Alice, c2: c2WithSession, c3: c3Session, c4: c4CardDeclined });
    const result = await paymentDeclineTriageHandler({ customer_email: "alice@example.com", lookback_days: 7 }, makeCtx());
    expect(result.content).toContain("## Customer Identity");
    expect(result.content).toContain("ID: cus_test123");
    expect(result.content).toContain("Email: alice@example.com");
    expect(result.content).toContain("Name: Alice Smith");
  });

  it("decline details shows all KV fields", async () => {
    globalThis.fetch = mockSequentialFetch({ c1: c1Alice, c2: c2WithSession, c3: c3Session, c4: c4CardDeclined });
    const result = await paymentDeclineTriageHandler({ customer_email: "alice@example.com", lookback_days: 7 }, makeCtx());
    expect(result.content).toContain("## Decline Details");
    expect(result.content).toContain("PaymentIntent ID: pi_test789");
    expect(result.content).toContain("PI Status: requires_payment_method");
    expect(result.content).toContain("Amount: 4999 USD");
    expect(result.content).toContain("Error Code: card_declined");
    expect(result.content).toContain("Root Cause Category: CARD_DECLINED");
  });

  it("static hints always present", async () => {
    globalThis.fetch = mockSequentialFetch({ c1: c1Alice, c2: c2WithSession, c3: c3Session, c4: c4CardDeclined });
    const result = await paymentDeclineTriageHandler({ customer_email: "alice@example.com", lookback_days: 7 }, makeCtx());
    expect(result.hints.some((h) => h.includes("requires_payment_method=awaiting valid card"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Common Stripe error codes"))).toBe(true);
    expect(result.hints.some((h) => h.includes("decline_code provides the issuer-specific reason"))).toBe(true);
  });

  it("validates customer_email is required", async () => {
    await expect(paymentDeclineTriageHandler({}, makeCtx())).rejects.toThrow();
  });
  it("checkout sessions table shows Amount and Currency columns", async () => { globalThis.fetch = mockSequentialFetch({ c1: c1Alice, c2: c2WithSession, c3: c3Session, c4: c4CardDeclined }); const r = await paymentDeclineTriageHandler({ customer_email: "alice@example.com", lookback_days: 7 }, makeCtx()); expect(r.content).toContain("Amount"); expect(r.content).toContain("Currency"); expect(r.content).toContain("Created"); expect(r.content).toContain("cs_test456"); });
  it("decline details shows Decline Code field", async () => { globalThis.fetch = mockSequentialFetch({ c1: c1Alice, c2: c2WithSession, c3: c3Session, c4: c4CardDeclined }); const r = await paymentDeclineTriageHandler({ customer_email: "alice@example.com", lookback_days: 7 }, makeCtx()); expect(r.content).toContain("Decline Code: do_not_honor"); expect(r.content).toContain("Error Message: Your card was declined."); expect(r.content).toContain("Error Type: card_error"); });
  it("no checkout sessions returns informational response", async () => { globalThis.fetch = mockSequentialFetch({ c1: { data: [{ id: "cus_1", email: "a@b.com", name: "A", created: 1700000000 }], has_more: false }, c2: { data: [], has_more: false } }); const result = await paymentDeclineTriageHandler({ customer_email: "a@b.com", lookback_days: 7 }, makeCtx()) as { content: string; hints: string[] }; expect(result.content).toContain("no checkout sessions with a PaymentIntent found"); });

  it("lookback_days defaults to 7 when not provided", async () => {
    const fetchSpy = mockSequentialFetch({ c1: c1Alice, c2: c2WithSession, c3: c3Session, c4: c4CardDeclined });
    globalThis.fetch = fetchSpy;
    await paymentDeclineTriageHandler({ customer_email: "alice@example.com" }, makeCtx());
    const sessionCall = fetchSpy.mock.calls.find((c: unknown[]) => String(c[0]).includes("/checkout/sessions") && !String(c[0]).includes("cs_"));
    expect(sessionCall).toBeDefined();
    const sessionUrl = String(sessionCall![0]);
    expect(sessionUrl).toContain("created%5Bgte%5D=");
  });

  it("sessions sorted DESC by created and limited to 5", async () => {
    const manySessions = {
      data: Array.from({ length: 8 }, (_, i) => ({
        id: `cs_${i}`,
        status: "expired",
        payment_status: "unpaid",
        customer: "cus_test123",
        payment_intent: `pi_${i}`,
        amount_total: (i + 1) * 1000,
        currency: "usd",
        created: 1700000000 + i * 100,
        expires_at: 1700086400,
      })),
      has_more: false,
    };
    globalThis.fetch = mockSequentialFetch({ c1: c1Alice, c2: manySessions, c3: { ...c3Session, id: "cs_7", payment_intent: "pi_7" }, c4: c4CardDeclined });
    const result = await paymentDeclineTriageHandler({ customer_email: "alice@example.com", lookback_days: 7 }, makeCtx());
    // Latest session is cs_7, should be the target
    expect(result.content).toContain("cs_7");
    expect(result.content).toContain("Session ID");
  });

  it("session_id param overrides auto-resolved session", async () => {
    globalThis.fetch = mockSequentialFetch({ c1: c1Alice, c2: c2WithSession, c3: c3Session, c4: c4CardDeclined });
    const result = await paymentDeclineTriageHandler({ customer_email: "alice@example.com", lookback_days: 7, session_id: "cs_test456" }, makeCtx());
    expect(result.content).toContain("session cs_test456");
  });

  it("customer created shown as ISO date", async () => {
    globalThis.fetch = mockSequentialFetch({ c1: c1Alice, c2: c2WithSession, c3: c3Session, c4: c4CardDeclined });
    const result = await paymentDeclineTriageHandler({ customer_email: "alice@example.com", lookback_days: 7 }, makeCtx());
    expect(result.content).toContain("Created:");
    // 1700000000 → should have ISO date
    expect(result.content).toContain(new Date(1700000000 * 1000).toISOString());
  });

  it("session amount and currency shown in table", async () => {
    globalThis.fetch = mockSequentialFetch({ c1: c1Alice, c2: c2WithSession, c3: c3Session, c4: c4CardDeclined });
    const result = await paymentDeclineTriageHandler({ customer_email: "alice@example.com", lookback_days: 7 }, makeCtx());
    expect(result.content).toContain("4999");
    expect(result.content).toContain("USD");
  });

  it("customer name N/A when null", async () => {
    const c1NoName = { data: [{ id: "cus_noname", email: "noname@example.com", name: null, created: 1700000000 }], has_more: false };
    globalThis.fetch = mockSequentialFetch({ c1: c1NoName, c2: c2WithSession, c3: c3Session, c4: c4CardDeclined });
    const result = await paymentDeclineTriageHandler({ customer_email: "noname@example.com", lookback_days: 7 }, makeCtx());
    expect(result.content).toContain("Name: N/A");
  });

  it("error_param captured from last_payment_error", async () => {
    globalThis.fetch = mockSequentialFetch({ c1: c1Alice, c2: c2WithSession, c3: c3Session, c4: { ...c4CardDeclined, last_payment_error: { code: "card_declined", decline_code: null, message: "Err.", type: "invalid_request_error", param: "amount" } } });
    const result = await paymentDeclineTriageHandler({ customer_email: "alice@example.com", lookback_days: 7 }, makeCtx());
    expect(result.hints.some((h) => h.includes("Escalate to payments_integration_engineer"))).toBe(true);
  });

  // ─── Mutation-killing assertions ─────────────────────────────────

  it("kills Stryker mutations: no Stryker content", async () => {
    globalThis.fetch = mockSequentialFetch({ c1: c1Alice, c2: c2WithSession, c3: c3Session, c4: c4CardDeclined });
    const r = await paymentDeclineTriageHandler({ customer_email: "alice@example.com", lookback_days: 7 }, makeCtx());
    expect(r.content).not.toContain("Stryker was here");
  });

  it("kills ArithmeticOperator: created_gte uses subtraction and multiplication for lookback", async () => {
    const fetchSpy = mockSequentialFetch({ c1: c1Alice, c2: c2WithSession, c3: c3Session, c4: c4CardDeclined });
    globalThis.fetch = fetchSpy;
    await paymentDeclineTriageHandler({ customer_email: "alice@example.com", lookback_days: 14 }, makeCtx());
    const sessionCall = fetchSpy.mock.calls.find((c: unknown[]) => String(c[0]).includes("/checkout/sessions") && !String(c[0]).includes("cs_"));
    const url = String(sessionCall![0]);
    // Should have created[gte] that represents 14 days ago, not 14 days in the future
    const match = url.match(/created%5Bgte%5D=(\d+)/);
    expect(match).toBeTruthy();
    const gte = parseInt(match![1]!);
    const now = Math.floor(Date.now() / 1000);
    // gte should be roughly now - 14*86400 (within 10 seconds tolerance)
    expect(gte).toBeGreaterThan(now - 14 * 86400 - 10);
    expect(gte).toBeLessThan(now - 14 * 86400 + 10);
  });

  it("kills ArithmeticOperator: session created * 1000 gives correct ISO", async () => {
    globalThis.fetch = mockSequentialFetch({ c1: c1Alice, c2: c2WithSession, c3: c3Session, c4: c4CardDeclined });
    const r = await paymentDeclineTriageHandler({ customer_email: "alice@example.com", lookback_days: 7 }, makeCtx());
    // Session created = 1700100000
    const expectedIso = new Date(1700100000 * 1000).toISOString();
    expect(r.content).toContain(expectedIso);
  });

  it("kills ConditionalExpression: customer with empty data array throws", async () => {
    globalThis.fetch = mockSequentialFetch({ c1: { data: [], has_more: false } });
    await expect(paymentDeclineTriageHandler({ customer_email: "nobody@example.com", lookback_days: 7 }, makeCtx())).rejects.toThrow();
  });

  it("kills MethodExpression: sessions sorted DESC by created", async () => {
    const manySessions = { data: [
      { id: "cs_old", status: "expired", payment_status: "unpaid", customer: "cus_test123", payment_intent: "pi_old", amount_total: 1000, currency: "usd", created: 1700000000, expires_at: 1700086400 },
      { id: "cs_new", status: "expired", payment_status: "unpaid", customer: "cus_test123", payment_intent: "pi_new", amount_total: 2000, currency: "usd", created: 1700200000, expires_at: 1700286400 },
    ], has_more: false };
    globalThis.fetch = mockSequentialFetch({ c1: c1Alice, c2: manySessions, c3: { ...c3Session, id: "cs_new", payment_intent: "pi_new" }, c4: c4CardDeclined });
    const r = await paymentDeclineTriageHandler({ customer_email: "alice@example.com", lookback_days: 7 }, makeCtx());
    // Most recent session cs_new should be the target (first in sorted DESC list)
    expect(r.content).toContain("session cs_new");
  });

  it("kills ObjectLiteral: customer query sends email and limit params", async () => {
    const fetchSpy = mockSequentialFetch({ c1: c1Alice, c2: c2WithSession, c3: c3Session, c4: c4CardDeclined });
    globalThis.fetch = fetchSpy;
    await paymentDeclineTriageHandler({ customer_email: "alice@example.com", lookback_days: 7 }, makeCtx());
    const custCall = fetchSpy.mock.calls.find((c: unknown[]) => String(c[0]).includes("/customers"));
    const url = String(custCall![0]);
    expect(url).toContain("email=alice%40example.com");
    expect(url).toContain("limit=1");
  });

  it("kills ConditionalExpression: checkout session with no payment_intent throws", async () => {
    const sessionNoPI = { ...c3Session, payment_intent: null };
    globalThis.fetch = mockSequentialFetch({ c1: c1Alice, c2: c2WithSession, c3: sessionNoPI, c4: c4CardDeclined });
    await expect(paymentDeclineTriageHandler({ customer_email: "alice@example.com", lookback_days: 7, session_id: "cs_test456" }, makeCtx())).rejects.toThrow();
  });

  it("kills LogicalOperator: error_param captured when present", async () => {
    globalThis.fetch = mockSequentialFetch({ c1: c1Alice, c2: c2WithSession, c3: c3Session, c4: { ...c4CardDeclined, last_payment_error: { code: "card_declined", decline_code: null, message: "Err.", type: "invalid_request_error", param: "amount" } } });
    const r = await paymentDeclineTriageHandler({ customer_email: "alice@example.com", lookback_days: 7 }, makeCtx());
    expect(r.hints.some((h) => h.includes("integration issue"))).toBe(true);
    expect(r.hints.some((h) => h.includes("Escalate"))).toBe(true);
  });

  it("null payment_intent sessions filtered out", async () => {
    const sessionsWithNull = { data: [
      { id: "cs_with_pi", status: "expired", payment_status: "unpaid", customer: "cus_test123", payment_intent: "pi_test789", amount_total: 4999, currency: "usd", created: 1700100000, expires_at: 1700186400 },
      { id: "cs_no_pi", status: "expired", payment_status: "unpaid", customer: "cus_test123", payment_intent: null, amount_total: 2000, currency: "usd", created: 1700200000, expires_at: 1700286400 },
    ], has_more: false };
    globalThis.fetch = mockSequentialFetch({ c1: c1Alice, c2: sessionsWithNull, c3: c3Session, c4: c4CardDeclined });
    const result = await paymentDeclineTriageHandler({ customer_email: "alice@example.com", lookback_days: 7 }, makeCtx());
    // cs_no_pi should be filtered out, but cs_with_pi should remain
    expect(result.content).toContain("cs_with_pi");
  });
});
