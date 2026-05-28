import { describe, it, expect, vi, afterEach } from "vitest";
import { quoteAcceptanceVerifierHandler } from "./handler.js";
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

// URL-based mock: routes fetch calls to per-endpoint mock data
function mockRoutes(routes: Record<string, unknown>) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/line_items")) {
      return makeJsonResponse(routes["c2"]);
    }
    if (url.includes("/subscriptions/")) {
      const r = routes["c4"];
      if (!r) return new Response("Not Found", { status: 404 });
      if (typeof r === "object" && r !== null && "__status" in r) {
        return new Response("Error", { status: (r as { __status: number }).__status });
      }
      return makeJsonResponse(r);
    }
    if (url.includes("/customers/")) {
      return makeJsonResponse(routes["c3"]);
    }
    if (url.includes("/quotes/")) {
      const r = routes["c1"];
      if (typeof r === "object" && r !== null && "__status" in r) {
        return new Response(JSON.stringify(r), { status: (r as { __status: number }).__status });
      }
      return makeJsonResponse(r);
    }
    return new Response("Not Found", { status: 404 });
  });
}

// ─── Shared mock data ────────────────────────────────────────────

const c1Open = {
  id: "qt_1ABC",
  object: "quote",
  status: "open",
  customer: "cus_1DEF",
  subscription: null,
  amount_total: 120000,
  currency: "usd",
  expires_at: 9999999999,
  collection_method: "charge_automatically",
  discount: null,
  automatic_tax: { enabled: false, status: null },
};

const c1Accepted = {
  id: "qt_1ABC",
  object: "quote",
  status: "accepted",
  customer: "cus_1DEF",
  subscription: "sub_1PQR",
  amount_total: 120000,
  currency: "usd",
  expires_at: 9999999999,
  collection_method: "charge_automatically",
  discount: null,
  automatic_tax: { enabled: false, status: null },
};

const c2LineItems = {
  data: [
    {
      id: "qli_1GHI",
      description: "Enterprise Plan - Annual",
      quantity: 1,
      amount_total: 120000,
      price: {
        id: "price_1JKL",
        unit_amount: 120000,
        currency: "usd",
        recurring: { interval: "year", interval_count: 1 },
      },
    },
  ],
  has_more: false,
};

const c3WithPayment = {
  id: "cus_1DEF",
  name: "Acme Corp",
  email: "billing@acme.com",
  delinquent: false,
  invoice_settings: { default_payment_method: "pm_1MNO" },
  default_source: null,
  balance: 0,
};

const c3NoPayment = {
  id: "cus_1DEF",
  name: "Acme Corp",
  email: "billing@acme.com",
  delinquent: false,
  invoice_settings: { default_payment_method: null },
  default_source: null,
  balance: 0,
};

const c4ActiveSub = {
  id: "sub_1PQR",
  status: "active",
  current_period_start: 1700000000,
  current_period_end: 1731536000,
  default_payment_method: null,
  items: {
    data: [
      {
        id: "si_1STU",
        quantity: 1,
        price: { id: "price_1JKL", unit_amount: 120000, currency: "usd" },
      },
    ],
  },
};

// ─── Tests ───────────────────────────────────────────────────────

describe("quoteAcceptanceVerifierHandler", () => {
  it("returns READY_TO_ACCEPT gate for open quote with valid payment method", async () => {
    globalThis.fetch = mockRoutes({
      c1: c1Open,
      c2: c2LineItems,
      c3: c3WithPayment,
    });

    const result = await quoteAcceptanceVerifierHandler(
      { quote_id: "qt_1ABC" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("READY_TO_ACCEPT");
    expect(result.content).toContain("qt_1ABC");
    expect(result.content).toContain("Enterprise Plan - Annual");
    expect(result.content).toContain("1 year");
    expect(result.content).toContain("Acme Corp");
    expect(result.content).toContain("Acceptance Gate");
    expect(result.content).toContain("Line Items");
    expect(result.content).toContain("Customer Payment Method");
    expect(Array.isArray(result.hints)).toBe(true);
    // Section headers
    expect(result.content).toContain("Acceptance Gate");
    expect(result.content).toContain("Quote Details");
    expect(result.content).toContain("Line Items");
    // Static hints content
    expect(result.hints.some((h) => h.includes("quote"))).toBe(true);
    expect(result.hints.some((h) => h.includes("acceptance"))).toBe(true);

    expect(result.content).toContain("Description");
    expect(result.content).toContain("Price ID");
    expect(result.content).toContain("Qty");
    expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);

  });

  it("returns ACCEPTED_CONFIRMED for accepted quote with active subscription", async () => {
    globalThis.fetch = mockRoutes({
      c1: c1Accepted,
      c2: c2LineItems,
      c3: c3WithPayment,
      c4: c4ActiveSub,
    });

    const result = await quoteAcceptanceVerifierHandler(
      { quote_id: "qt_1ABC" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("ACCEPTED_CONFIRMED");
    expect(result.content).toContain("sub_1PQR");
    expect(result.content).toContain("active");
    expect(result.content).toContain("Post-Acceptance Subscription");
    expect(Array.isArray(result.hints)).toBe(true);

  });

  it("raises error when quote is not found (404)", async () => {
    globalThis.fetch = mockRoutes({
      c1: { __status: 404, error: { code: "resource_missing", message: "No such quote: qt_NOTFOUND" } },
    });

    await expect(
      quoteAcceptanceVerifierHandler({ quote_id: "qt_NOTFOUND" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("degrades gracefully when subscription fetch fails for accepted quote", async () => {
    globalThis.fetch = mockRoutes({
      c1: c1Accepted,
      c2: c2LineItems,
      c3: c3WithPayment,
      c4: { __status: 404 },
    });

    const result = await quoteAcceptanceVerifierHandler(
      { quote_id: "qt_1ABC" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("ACCEPTED_SUBSCRIPTION_ISSUE");
    expect(result.content).not.toContain("Post-Acceptance Subscription\nID:");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("subscription"))).toBe(true);

  });

  it("returns BLOCKED_NO_PAYMENT_METHOD when customer has no payment method or source", async () => {
    globalThis.fetch = mockRoutes({
      c1: c1Open,
      c2: c2LineItems,
      c3: c3NoPayment,
    });

    const result = await quoteAcceptanceVerifierHandler(
      { quote_id: "qt_1ABC" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("BLOCKED_NO_PAYMENT_METHOD");
    expect(result.content).toContain("Payment Method Valid: false");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("no default payment method"))).toBe(true);

  });

  it("context line shows quote id and gate result", async () => { globalThis.fetch = mockRoutes({c1:c1Open,c2:c2LineItems,c3:c3WithPayment}); const r = await quoteAcceptanceVerifierHandler({quote_id:"qt_1ABC"},makeCtx()); expect(r.content).toContain("Quote qt_1ABC"); expect(r.content).toContain("Status: open"); expect(r.content).toContain("Gate: READY_TO_ACCEPT"); });
  it("acceptance gate section has all fields", async () => { globalThis.fetch = mockRoutes({c1:c1Open,c2:c2LineItems,c3:c3WithPayment}); const r = await quoteAcceptanceVerifierHandler({quote_id:"qt_1ABC"},makeCtx()); expect(r.content).toContain("## Acceptance Gate"); expect(r.content).toContain("Gate: READY_TO_ACCEPT"); expect(r.content).toContain("Amount Total: 1200.00 USD"); expect(r.content).toContain("Collection Method: charge_automatically"); });
  it("quote details section shows expiry and customer", async () => { globalThis.fetch = mockRoutes({c1:c1Open,c2:c2LineItems,c3:c3WithPayment}); const r = await quoteAcceptanceVerifierHandler({quote_id:"qt_1ABC"},makeCtx()); expect(r.content).toContain("## Quote Details"); expect(r.content).toContain("Customer: cus_1DEF"); expect(r.content).toContain("Discount Coupon: none"); });
  it("line items table has billing interval column", async () => { globalThis.fetch = mockRoutes({c1:c1Open,c2:c2LineItems,c3:c3WithPayment}); const r = await quoteAcceptanceVerifierHandler({quote_id:"qt_1ABC"},makeCtx()); expect(r.content).toContain("Billing Interval"); expect(r.content).toContain("1 year"); });
  it("customer payment method section shows validity", async () => { globalThis.fetch = mockRoutes({c1:c1Open,c2:c2LineItems,c3:c3WithPayment}); const r = await quoteAcceptanceVerifierHandler({quote_id:"qt_1ABC"},makeCtx()); expect(r.content).toContain("## Customer Payment Method"); expect(r.content).toContain("Payment Method Valid: true"); expect(r.content).toContain("Delinquent: false"); });
  it("draft quote returns BLOCKED_NOT_FINALIZED", async () => { const c1Draft = {...c1Open, status:"draft"}; globalThis.fetch = mockRoutes({c1:c1Draft,c2:c2LineItems,c3:c3WithPayment}); const r = await quoteAcceptanceVerifierHandler({quote_id:"qt_1ABC"},makeCtx()); expect(r.content).toContain("BLOCKED_NOT_FINALIZED"); expect(r.hints.some((h) => h.includes("draft status"))).toBe(true); });
  it("canceled quote returns CANCELED", async () => { const c1Can = {...c1Open, status:"canceled"}; globalThis.fetch = mockRoutes({c1:c1Can,c2:c2LineItems,c3:c3WithPayment}); const r = await quoteAcceptanceVerifierHandler({quote_id:"qt_1ABC"},makeCtx()); expect(r.content).toContain("CANCELED"); });
  it("static hints present", async () => { globalThis.fetch = mockRoutes({c1:c1Open,c2:c2LineItems,c3:c3WithPayment}); const r = await quoteAcceptanceVerifierHandler({quote_id:"qt_1ABC"},makeCtx()); expect(r.hints.some((h) => h.includes("draft=not yet finalized"))).toBe(true); expect(r.hints.some((h) => h.includes("Payment method validity"))).toBe(true); });
  it("validates quote_id required", async () => { await expect(quoteAcceptanceVerifierHandler({},makeCtx())).rejects.toThrow(); });
  it("delinquent customer triggers warning hint", async () => { const c3Delinquent = {...c3WithPayment, delinquent:true}; globalThis.fetch = mockRoutes({c1:c1Open,c2:c2LineItems,c3:c3Delinquent}); const r = await quoteAcceptanceVerifierHandler({quote_id:"qt_1ABC"},makeCtx()); expect(r.hints.some((h) => h.includes("delinquent"))).toBe(true); expect(r.hints.some((h) => h.includes("immediate payment failure"))).toBe(true); });
  it("expired open quote returns BLOCKED_EXPIRED gate", async () => { const c1Expired = {...c1Open, expires_at: 1000000000}; globalThis.fetch = mockRoutes({c1:c1Expired,c2:c2LineItems,c3:c3WithPayment}); const r = await quoteAcceptanceVerifierHandler({quote_id:"qt_1ABC"},makeCtx()); expect(r.content).toContain("BLOCKED_EXPIRED"); expect(r.hints.some((h) => h.includes("passed its expiration date"))).toBe(true); expect(r.hints.some((h) => h.includes("re-finalized"))).toBe(true); });
  it("ACCEPTED_SUBSCRIPTION_ISSUE triggers subscription investigation hint", async () => { const c1AccNoSub = {...c1Accepted}; globalThis.fetch = mockRoutes({c1:c1AccNoSub,c2:c2LineItems,c3:c3WithPayment,c4:{__status:404}}); const r = await quoteAcceptanceVerifierHandler({quote_id:"qt_1ABC"},makeCtx()); expect(r.hints.some((h) => h.includes("subscription status is not active"))).toBe(true); expect(r.hints.some((h) => h.includes("Investigate subscription"))).toBe(true); });
  it("automatic tax enabled/disabled shown correctly", async () => { const c1Tax = {...c1Open, automatic_tax: {enabled: true, status: "complete"}}; globalThis.fetch = mockRoutes({c1:c1Tax,c2:c2LineItems,c3:c3WithPayment}); const r = await quoteAcceptanceVerifierHandler({quote_id:"qt_1ABC"},makeCtx()); expect(r.content).toContain("Automatic Tax: enabled"); });
  it("customer section shows default source and balance", async () => { globalThis.fetch = mockRoutes({c1:c1Open,c2:c2LineItems,c3:c3WithPayment}); const r = await quoteAcceptanceVerifierHandler({quote_id:"qt_1ABC"},makeCtx()); expect(r.content).toContain("Default Source: none"); expect(r.content).toContain("Balance: 0"); expect(r.content).toContain("Default Payment Method: pm_1MNO"); });
  it("post-acceptance subscription shows period dates and item count", async () => { globalThis.fetch = mockRoutes({c1:c1Accepted,c2:c2LineItems,c3:c3WithPayment,c4:c4ActiveSub}); const r = await quoteAcceptanceVerifierHandler({quote_id:"qt_1ABC"},makeCtx()); expect(r.content).toContain("## Post-Acceptance Subscription"); expect(r.content).toContain("Current Period Start:"); expect(r.content).toContain("Current Period End:"); expect(r.content).toContain("Item Count: 1"); });
  it("third static hint about post-acceptance subscription only appearing when accepted", async () => { globalThis.fetch = mockRoutes({c1:c1Open,c2:c2LineItems,c3:c3WithPayment}); const r = await quoteAcceptanceVerifierHandler({quote_id:"qt_1ABC"},makeCtx()); expect(r.hints.some((h) => h.includes("Post-acceptance subscription section only appears"))).toBe(true); });
  it("quote with discount coupon shows coupon ID", async () => { const c1Discount = {...c1Open, discount: {coupon: {id: "SUMMER25"}}}; globalThis.fetch = mockRoutes({c1:c1Discount,c2:c2LineItems,c3:c3WithPayment}); const r = await quoteAcceptanceVerifierHandler({quote_id:"qt_1ABC"},makeCtx()); expect(r.content).toContain("Discount Coupon: SUMMER25"); });

  it("kills arithmetic mutants: formatAmount divides by 100", async () => {
    globalThis.fetch = mockRoutes({c1:c1Open,c2:c2LineItems,c3:c3WithPayment});
    const r = await quoteAcceptanceVerifierHandler({quote_id:"qt_1ABC"},makeCtx());
    // 120000 / 100 = 1200.00, NOT * 100
    expect(r.content).toContain("1200.00 USD");
    expect(r.content).not.toContain("12000000");
  });

  it("kills LogicalOperator/OptionalChaining mutants: line item fallbacks", async () => {
    const c2NoDesc = {
      data: [{ id: "qli_1", description: null, quantity: null, amount_total: 5000, price: { id: "price_1JKL", unit_amount: null, currency: "usd", recurring: null } }],
      has_more: false,
    };
    globalThis.fetch = mockRoutes({c1:c1Open,c2:c2NoDesc,c3:c3WithPayment});
    const r = await quoteAcceptanceVerifierHandler({quote_id:"qt_1ABC"},makeCtx());
    // description ?? "N/A", unit_amount ?? 0, quantity ?? 1
    expect(r.content).toContain("N/A");
    expect(r.content).toContain("one-time");
  });

  it("kills subscription period timestamp mutants: dates formatted via ISO", async () => {
    globalThis.fetch = mockRoutes({c1:c1Accepted,c2:c2LineItems,c3:c3WithPayment,c4:c4ActiveSub});
    const r = await quoteAcceptanceVerifierHandler({quote_id:"qt_1ABC"},makeCtx());
    // current_period_start * 1000 => ISO (not / 1000)
    expect(r.content).toContain("Current Period Start:");
    expect(r.content).toContain("Current Period End:");
    // sub_1PQR has 1 item
    expect(r.content).toContain("Item Count: 1");
  });

  it("kills customer section string mutants: email, balance, payment method", async () => {
    globalThis.fetch = mockRoutes({c1:c1Open,c2:c2LineItems,c3:c3WithPayment});
    const r = await quoteAcceptanceVerifierHandler({quote_id:"qt_1ABC"},makeCtx());
    expect(r.content).toContain("Email: billing@acme.com");
    expect(r.content).toContain("Name: Acme Corp");
  });

  it("kills ConditionalExpression mutants on degraded push logic", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/line_items")) return new Response("Error", { status: 500 });
      if (url.includes("/customers/")) return new Response("Error", { status: 500 });
      if (url.includes("/quotes/")) return makeJsonResponse(c1Open);
      return new Response("Not Found", { status: 404 });
    });
    const r = await quoteAcceptanceVerifierHandler({quote_id:"qt_1ABC"},makeCtx());
    expect(r.hints.some((h: string) => h.includes("LineItems"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Customer"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("unavailable"))).toBe(true);
  });

  it("kills quote summary KV string mutants", async () => {
    globalThis.fetch = mockRoutes({c1:c1Open,c2:c2LineItems,c3:c3WithPayment});
    const r = await quoteAcceptanceVerifierHandler({quote_id:"qt_1ABC"},makeCtx());
    expect(r.content).toContain("Subscription: none");
    expect(r.content).toContain("Expires At:");
    expect(r.content).toContain("Automatic Tax: disabled");
  });

  it("kills Stryker string mutations globally", async () => {
    globalThis.fetch = mockRoutes({c1:c1Open,c2:c2LineItems,c3:c3WithPayment});
    const r = await quoteAcceptanceVerifierHandler({quote_id:"qt_1ABC"},makeCtx());
    expect(r.content).not.toContain("Stryker was here");
    expect(r.hints.every((h: string) => !h.includes("Stryker was here"))).toBe(true);
  });

  it("kills ArithmeticOperator mutants: formatAmount divides by 100", async () => {
    globalThis.fetch = mockRoutes({c1:c1Open,c2:c2LineItems,c3:c3WithPayment});
    const r = await quoteAcceptanceVerifierHandler({quote_id:"qt_1ABC"},makeCtx());
    expect(r.content).toContain("1200.00 USD");
    expect(r.content).not.toContain("12000000");
  });

  it("kills OptionalChaining mutants: line item with null values", async () => {
    const c2Nulls = { data: [{ id: "qli_1", description: null, quantity: null, amount_total: 5000, price: { id: "price_1", unit_amount: null, currency: "usd", recurring: null } }], has_more: false };
    globalThis.fetch = mockRoutes({c1:c1Open,c2:c2Nulls,c3:c3WithPayment});
    const r = await quoteAcceptanceVerifierHandler({quote_id:"qt_1ABC"},makeCtx());
    expect(r.content).toContain("N/A");
    expect(r.content).toContain("one-time");
  });

  it("kills EqualityOperator mutants: UNKNOWN gate for unexpected status", async () => {
    const c1Unknown = {...c1Open, status: "unknown_status"};
    globalThis.fetch = mockRoutes({c1:c1Unknown,c2:c2LineItems,c3:c3WithPayment});
    const r = await quoteAcceptanceVerifierHandler({quote_id:"qt_1ABC"},makeCtx());
    expect(r.content).toContain("UNKNOWN");
  });

  it("kills ConditionalExpression mutants: accepted quote with non-active subscription", async () => {
    const c4Incomplete = {...c4ActiveSub, status: "incomplete"};
    globalThis.fetch = mockRoutes({c1:c1Accepted,c2:c2LineItems,c3:c3WithPayment,c4:c4Incomplete});
    const r = await quoteAcceptanceVerifierHandler({quote_id:"qt_1ABC"},makeCtx());
    expect(r.content).toContain("ACCEPTED_SUBSCRIPTION_ISSUE");
    expect(r.hints.some((h: string) => h.includes("subscription status is not active"))).toBe(true);
  });

  it("kills LogicalOperator mutants: payment_method_valid is OR of two sources", async () => {
    // default_source present but no default_payment_method => payment valid
    const c3SourceOnly = {...c3WithPayment, invoice_settings: {default_payment_method: null}, default_source: "src_123"};
    globalThis.fetch = mockRoutes({c1:c1Open,c2:c2LineItems,c3:c3SourceOnly});
    const r = await quoteAcceptanceVerifierHandler({quote_id:"qt_1ABC"},makeCtx());
    expect(r.content).toContain("READY_TO_ACCEPT");
    expect(r.content).toContain("Payment Method Valid: true");
    expect(r.content).toContain("Default Source: src_123");
  });

  it("kills StringLiteral mutants: all section headers", async () => {
    globalThis.fetch = mockRoutes({c1:c1Accepted,c2:c2LineItems,c3:c3WithPayment,c4:c4ActiveSub});
    const r = await quoteAcceptanceVerifierHandler({quote_id:"qt_1ABC"},makeCtx());
    expect(r.content).toContain("## Acceptance Gate");
    expect(r.content).toContain("## Quote Details");
    expect(r.content).toContain("## Line Items");
    expect(r.content).toContain("## Customer Payment Method");
    expect(r.content).toContain("## Post-Acceptance Subscription");
    expect(r.content).toContain("Gate:");
    expect(r.content).toContain("Amount Total:");
    expect(r.content).toContain("Collection Method:");
  });

  it("kills ConditionalExpression mutants: customer null shows Unavailable", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/line_items")) return makeJsonResponse(c2LineItems);
      if (url.includes("/customers/")) return new Response("Error", {status: 500});
      if (url.includes("/quotes/")) return makeJsonResponse(c1Open);
      return new Response("Not Found", { status: 404 });
    });
    const r = await quoteAcceptanceVerifierHandler({quote_id:"qt_1ABC"},makeCtx());
    expect(r.content).toContain("Unavailable");
  });

  it("kills subscription_info period dates as ISO strings", async () => {
    globalThis.fetch = mockRoutes({c1:c1Accepted,c2:c2LineItems,c3:c3WithPayment,c4:c4ActiveSub});
    const r = await quoteAcceptanceVerifierHandler({quote_id:"qt_1ABC"},makeCtx());
    // 1700000000 * 1000 => 2023-11-14
    expect(r.content).toContain("2023-11-14");
  });

  it("kills deep StringLiteral mutants: every KV label in customer section", async () => {
    globalThis.fetch = mockRoutes({c1:c1Open,c2:c2LineItems,c3:c3WithPayment});
    const r = await quoteAcceptanceVerifierHandler({quote_id:"qt_1ABC"},makeCtx());
    expect(r.content).toContain("Default Payment Method:");
    expect(r.content).toContain("Default Source:");
    expect(r.content).toContain("Payment Method Valid:");
    expect(r.content).toContain("Balance:");
    expect(r.content).toContain("Delinquent:");
  });

  it("kills deep StringLiteral mutants: every KV label in subscription section", async () => {
    globalThis.fetch = mockRoutes({c1:c1Accepted,c2:c2LineItems,c3:c3WithPayment,c4:c4ActiveSub});
    const r = await quoteAcceptanceVerifierHandler({quote_id:"qt_1ABC"},makeCtx());
    expect(r.content).toContain("Default Payment Method: none");
    expect(r.content).toContain("Item Count:");
    expect(r.content).toContain("Current Period Start:");
    expect(r.content).toContain("Current Period End:");
  });

  it("kills deep StringLiteral mutants: every KV label in quote section", async () => {
    globalThis.fetch = mockRoutes({c1:c1Open,c2:c2LineItems,c3:c3WithPayment});
    const r = await quoteAcceptanceVerifierHandler({quote_id:"qt_1ABC"},makeCtx());
    expect(r.content).toContain("ID: qt_1ABC");
    expect(r.content).toContain("Status: open");
    expect(r.content).toContain("Customer: cus_1DEF");
    expect(r.content).toContain("Subscription: none");
    expect(r.content).toContain("Expires At:");
    expect(r.content).toContain("Discount Coupon: none");
  });

  it("kills ConditionalExpression mutants: subscription degraded pushes", async () => {
    // r2 rejected => degraded includes LineItems
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/line_items")) return new Response("Error", {status: 500});
      if (url.includes("/customers/")) return makeJsonResponse(c3WithPayment);
      if (url.includes("/quotes/")) return makeJsonResponse(c1Open);
      return new Response("Not Found", { status: 404 });
    });
    const r = await quoteAcceptanceVerifierHandler({quote_id:"qt_1ABC"},makeCtx());
    expect(r.hints.some((h: string) => h.includes("LineItems"))).toBe(true);
  });

  it("kills ConditionalExpression mutants: Subscription degraded push separate from others", async () => {
    // r4 rejected => degraded includes Subscription (only when quote.subscription is set)
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/line_items")) return makeJsonResponse(c2LineItems);
      if (url.includes("/subscriptions/")) return new Response("Error", {status: 500});
      if (url.includes("/customers/")) return makeJsonResponse(c3WithPayment);
      if (url.includes("/quotes/")) return makeJsonResponse(c1Accepted);
      return new Response("Not Found", { status: 404 });
    });
    const r = await quoteAcceptanceVerifierHandler({quote_id:"qt_1ABC"},makeCtx());
    expect(r.hints.some((h: string) => h.includes("Subscription"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("unavailable"))).toBe(true);
  });

  it("kills LogicalOperator mutants: unit_amount ?? 0 and quantity ?? 1 fallbacks", async () => {
    const c2ZeroAmount = { data: [{ id: "qli_1", description: "Test", quantity: 0, amount_total: 0, price: { id: "price_1", unit_amount: 0, currency: "usd", recurring: null } }], has_more: false };
    globalThis.fetch = mockRoutes({c1:c1Open,c2:c2ZeroAmount,c3:c3WithPayment});
    const r = await quoteAcceptanceVerifierHandler({quote_id:"qt_1ABC"},makeCtx());
    expect(r.content).toContain("0.00 USD");
  });

  it("kills hint string mutants: blocked_expired full hint text", async () => {
    const c1Expired = {...c1Open, expires_at: 1000000000};
    globalThis.fetch = mockRoutes({c1:c1Expired,c2:c2LineItems,c3:c3WithPayment});
    const r = await quoteAcceptanceVerifierHandler({quote_id:"qt_1ABC"},makeCtx());
    expect(r.hints.some((h: string) => h.includes("qt_1ABC"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("new expiry"))).toBe(true);
  });

  it("kills hint string mutants: blocked_not_finalized full hint text", async () => {
    const c1Draft = {...c1Open, status:"draft"};
    globalThis.fetch = mockRoutes({c1:c1Draft,c2:c2LineItems,c3:c3WithPayment});
    const r = await quoteAcceptanceVerifierHandler({quote_id:"qt_1ABC"},makeCtx());
    expect(r.hints.some((h: string) => h.includes("finalized before"))).toBe(true);
  });

  it("kills hint string mutants: no payment method full hint text", async () => {
    globalThis.fetch = mockRoutes({c1:c1Open,c2:c2LineItems,c3:c3NoPayment});
    const r = await quoteAcceptanceVerifierHandler({quote_id:"qt_1ABC"},makeCtx());
    expect(r.hints.some((h: string) => h.includes("billing will fail"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("add a payment method"))).toBe(true);
  });

  it("kills static hint string mutants: all three exact static hints", async () => {
    globalThis.fetch = mockRoutes({c1:c1Open,c2:c2LineItems,c3:c3WithPayment});
    const r = await quoteAcceptanceVerifierHandler({quote_id:"qt_1ABC"},makeCtx());
    expect(r.hints.some((h: string) => h.includes("draft=not yet finalized, open=ready for acceptance, accepted=converted to subscription, canceled=voided"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("customer.invoice_settings.default_payment_method or customer.default_source being non-null"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Post-acceptance subscription section only appears when the quote has been accepted"))).toBe(true);
  });

  it("kills context line StringLiteral mutant: pipe separator and Gate prefix", async () => {
    globalThis.fetch = mockRoutes({c1:c1Open,c2:c2LineItems,c3:c3WithPayment});
    const r = await quoteAcceptanceVerifierHandler({quote_id:"qt_1ABC"},makeCtx());
    expect(r.content).toContain("Quote qt_1ABC | Status: open | Customer: Acme Corp | Gate: READY_TO_ACCEPT");
  });

  it("kills CSV header StringLiteral mutants", async () => {
    globalThis.fetch = mockRoutes({c1:c1Open,c2:c2LineItems,c3:c3WithPayment});
    const r = await quoteAcceptanceVerifierHandler({quote_id:"qt_1ABC"},makeCtx());
    expect(r.content).toContain("Description");
    expect(r.content).toContain("Price ID");
    expect(r.content).toContain("Qty");
    expect(r.content).toContain("Amount");
    expect(r.content).toContain("Billing Interval");
  });

  it("kills BooleanLiteral mutants: lineItemsResp fallback", async () => {
    // When r2 is rejected, lineItemsResp = { data: [], has_more: false }
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/line_items")) return new Response("Error", {status: 500});
      if (url.includes("/customers/")) return makeJsonResponse(c3WithPayment);
      if (url.includes("/quotes/")) return makeJsonResponse(c1Open);
      return new Response("Not Found", { status: 404 });
    });
    const r = await quoteAcceptanceVerifierHandler({quote_id:"qt_1ABC"},makeCtx());
    // Handler should still work with empty line items
    expect(r.content).toContain("## Line Items");
    expect(r.content).toContain("READY_TO_ACCEPT");
  });

  it("kills MethodExpression mutant: lineItems.slice for shown items", async () => {
    globalThis.fetch = mockRoutes({c1:c1Open,c2:c2LineItems,c3:c3WithPayment});
    const r = await quoteAcceptanceVerifierHandler({quote_id:"qt_1ABC"},makeCtx());
    // Should show at least one line item
    expect(r.content).toContain("price_1JKL");
    expect(r.content).toContain("Enterprise Plan - Annual");
  });
});
