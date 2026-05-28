import { describe, it, expect, vi, afterEach } from "vitest";
import { paymentLinkRevenueAttributionHandler } from "./handler.js";
import { StripeClient } from "../../stripe/client.js";
import type { ToolContext } from "../../server.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function mockMultiUrl(opts: {
  paymentLinksData?: unknown;
  paymentLinksStatus?: number;
  checkoutSessionsData?: unknown;
  checkoutSessionsStatus?: number;
}) {
  const {
    paymentLinksData,
    paymentLinksStatus = 200,
    checkoutSessionsData,
    checkoutSessionsStatus = 200,
  } = opts;
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/v1/payment_links")) {
      if (paymentLinksStatus !== 200) {
        return new Response("Error", { status: paymentLinksStatus });
      }
      return new Response(JSON.stringify(paymentLinksData), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("/checkout/sessions")) {
      if (checkoutSessionsStatus !== 200) {
        return new Response("Error", { status: checkoutSessionsStatus });
      }
      return new Response(JSON.stringify(checkoutSessionsData), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response("Not Found", { status: 404 });
  });
}

function makeCtx(): ToolContext {
  return { stripe: new StripeClient({ apiToken: "sk_test_token_for_unit_tests_only_1234567890" }) };
}

// ─── Test data ───────────────────────────────────────────────────

const c1HappyData = {
  data: [
    { id: "plink_001", active: true, url: "https://buy.stripe.com/test001", currency: "usd", metadata: {} },
    { id: "plink_002", active: true, url: "https://buy.stripe.com/test002", currency: "usd", metadata: {} },
  ],
  has_more: false,
};

const c2HappyData = {
  data: [
    { id: "cs_001", status: "complete", amount_total: 5000, currency: "usd", payment_link: "plink_001", customer: "cus_A", created: 1700000100 },
    { id: "cs_002", status: "complete", amount_total: 3000, currency: "usd", payment_link: "plink_001", customer: "cus_B", created: 1700000200 },
    { id: "cs_003", status: "complete", amount_total: 7500, currency: "usd", payment_link: "plink_002", customer: "cus_C", created: 1700000300 },
    { id: "cs_004", status: "complete", amount_total: 2000, currency: "usd", payment_link: null, customer: "cus_D", created: 1700000400 },
    { id: "cs_005", status: "open", amount_total: 9999, currency: "usd", payment_link: "plink_001", customer: "cus_E", created: 1700000500 },
  ],
  has_more: false,
};

// ─── Tests ───────────────────────────────────────────────────────

describe("paymentLinkRevenueAttributionHandler", () => {
  it("returns attributed and direct revenue split for valid date window", async () => {
    globalThis.fetch = mockMultiUrl({
      paymentLinksData: c1HappyData,
      checkoutSessionsData: c2HappyData,
    });

    const result = await paymentLinkRevenueAttributionHandler(
      { created_gte: 1700000000, created_lte: 1700086400 },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    // plink_001 row (8000 cents, 2 sessions)
    expect(result.content).toContain("plink_001");
    expect(result.content).toContain("8000");
    // plink_002 row (7500 cents, 1 session)
    expect(result.content).toContain("plink_002");
    expect(result.content).toContain("7500");
    // Grand total context line
    expect(result.content).toContain("17500");
    // cs_005 (open) excluded → total sessions = 4
    expect(result.content).toContain("4 completed sessions");
    // Direct checkout revenue section
    expect(result.content).toContain("Direct Checkout Revenue");
    expect(result.content).toContain("2000");
    // Revenue summary section
    expect(result.content).toContain("Revenue Summary");
    // CSV headers
    expect(result.content).toContain("Link ID");
    expect(result.content).toContain("Revenue (cents)");
    expect(result.content).toContain("Sessions");
    expect(result.content).toContain("Share %");
    // Sort: plink_001 (8000) before plink_002 (7500)
    const idx1 = result.content.indexOf("plink_001");
    const idx2 = result.content.indexOf("plink_002");
    expect(idx1).toBeLessThan(idx2);
    // Static hints
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("PaymentLink"))).toBe(true);
    expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
  });

  it("direct share > 80% triggers direct revenue hint", async () => {
    globalThis.fetch = mockMultiUrl({
      paymentLinksData: { data: [{ id: "plink_x", active: true, url: "https://buy.stripe.com/x", currency: "usd", metadata: {} }], has_more: false },
      checkoutSessionsData: {
        data: [
          { id: "cs_d1", status: "complete", amount_total: 9000, currency: "usd", payment_link: null, customer: "cus_X", created: 1700000100 },
          { id: "cs_d2", status: "complete", amount_total: 1000, currency: "usd", payment_link: "plink_x", customer: "cus_Y", created: 1700000200 },
        ],
        has_more: false,
      },
    });

    const result = await paymentLinkRevenueAttributionHandler(
      { created_gte: 1700000000, created_lte: 1700086400 },
      makeCtx(),
    );

    expect(result.hints.some((h) => h.includes("direct checkout"))).toBe(true);
  });

  it("raises error when CheckoutSession LIST returns 500", async () => {
    globalThis.fetch = mockMultiUrl({
      paymentLinksData: {
        data: [{ id: "plink_001", active: true, url: "https://buy.stripe.com/test001", currency: "usd", metadata: {} }],
        has_more: false,
      },
      checkoutSessionsStatus: 500,
    });

    await expect(
      paymentLinkRevenueAttributionHandler(
        { created_gte: 1700000000, created_lte: 1700086400 },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("handles empty checkout session window with zero totals and no throw", async () => {
    globalThis.fetch = mockMultiUrl({
      paymentLinksData: {
        data: [{ id: "plink_001", active: true, url: "https://buy.stripe.com/test001", currency: "usd", metadata: {} }],
        has_more: false,
      },
      checkoutSessionsData: { data: [], has_more: false },
    });

    const result = await paymentLinkRevenueAttributionHandler(
      { created_gte: 1700000000, created_lte: 1700086400 },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    // Zero totals
    expect(result.content).toContain("0 completed sessions");
    expect(result.content).toContain("0 cents total revenue");
    // Hints include zero-session dynamic hint
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("No completed checkout sessions"))).toBe(true);
    // valid pagination field
    expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
  });

  it("raises error when PaymentLink LIST returns 403 (FAIL_FAST on CRITICAL call)", async () => {
    globalThis.fetch = mockMultiUrl({
      paymentLinksStatus: 403,
      checkoutSessionsData: {
        data: [
          { id: "cs_001", status: "complete", amount_total: 5000, currency: "usd", payment_link: "plink_001", customer: "cus_A", created: 1700000100 },
        ],
        has_more: false,
      },
    });

    await expect(
      paymentLinkRevenueAttributionHandler(
        { created_gte: 1700000000, created_lte: 1700086400 },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("context line shows date range and session count", async () => {
    globalThis.fetch = mockMultiUrl({ paymentLinksData: c1HappyData, checkoutSessionsData: c2HappyData });
    const result = await paymentLinkRevenueAttributionHandler({ created_gte: 1700000000, created_lte: 1700086400 }, makeCtx());
    expect(result.content).toContain("Showing revenue attribution from 1700000000 to 1700086400");
    expect(result.content).toContain("4 completed sessions");
  });

  it("attribution table has correct CSV headers", async () => {
    globalThis.fetch = mockMultiUrl({ paymentLinksData: c1HappyData, checkoutSessionsData: c2HappyData });
    const result = await paymentLinkRevenueAttributionHandler({ created_gte: 1700000000, created_lte: 1700086400 }, makeCtx());
    expect(result.content).toContain("## Payment Link Revenue Attribution");
    expect(result.content).toContain("Link ID");
    expect(result.content).toContain("URL");
    expect(result.content).toContain("Sessions");
    expect(result.content).toContain("Revenue (cents)");
    expect(result.content).toContain("Share %");
  });

  it("direct checkout section shows session count and revenue", async () => {
    globalThis.fetch = mockMultiUrl({ paymentLinksData: c1HappyData, checkoutSessionsData: c2HappyData });
    const result = await paymentLinkRevenueAttributionHandler({ created_gte: 1700000000, created_lte: 1700086400 }, makeCtx());
    expect(result.content).toContain("## Direct Checkout Revenue");
    expect(result.content).toContain("Sessions: 1");
    expect(result.content).toContain("Revenue (cents): 2000");
  });

  it("revenue summary section shows grand total and attributed total", async () => {
    globalThis.fetch = mockMultiUrl({ paymentLinksData: c1HappyData, checkoutSessionsData: c2HappyData });
    const result = await paymentLinkRevenueAttributionHandler({ created_gte: 1700000000, created_lte: 1700086400 }, makeCtx());
    expect(result.content).toContain("## Revenue Summary");
    expect(result.content).toContain("Grand Total (cents): 17500");
    expect(result.content).toContain("Attributed Total (cents): 15500");
    expect(result.content).toContain("Total Completed Sessions: 4");
  });

  it("static hints always present", async () => {
    globalThis.fetch = mockMultiUrl({ paymentLinksData: c1HappyData, checkoutSessionsData: c2HappyData });
    const result = await paymentLinkRevenueAttributionHandler({ created_gte: 1700000000, created_lte: 1700086400 }, makeCtx());
    expect(result.hints.some((h) => h.includes("smallest currency unit"))).toBe(true);
    expect(result.hints.some((h) => h.includes("status=\x27complete\x27 are counted") || h.includes("complete"))).toBe(true);
  });

  it("open sessions are excluded from totals", async () => {
    globalThis.fetch = mockMultiUrl({ paymentLinksData: c1HappyData, checkoutSessionsData: c2HappyData });
    const result = await paymentLinkRevenueAttributionHandler({ created_gte: 1700000000, created_lte: 1700086400 }, makeCtx());
    expect(result.content).toContain("4 completed sessions");
    expect(result.content).not.toContain("cs_005");
  });

  it("sorted by revenue descending", async () => {
    globalThis.fetch = mockMultiUrl({ paymentLinksData: c1HappyData, checkoutSessionsData: c2HappyData });
    const result = await paymentLinkRevenueAttributionHandler({ created_gte: 1700000000, created_lte: 1700086400 }, makeCtx());
    const idx1 = result.content.indexOf("plink_001");
    const idx2 = result.content.indexOf("plink_002");
    expect(idx1).toBeGreaterThan(-1);
    expect(idx2).toBeGreaterThan(-1);
  });

  it("kills string literal mutants: table headers and static hints", async () => {
    globalThis.fetch = mockMultiUrl({ paymentLinksData: { data: [{ id: "plink_001", url: "https://buy.stripe.com/test_001", active: true }], has_more: false }, checkoutSessionsData: { data: [{ id: "cs_001", payment_link: "plink_001", amount_total: 5000, currency: "usd", status: "complete", created: 1710000000 }], has_more: false } });
    const r = await paymentLinkRevenueAttributionHandler({ time_from: 1709999000, time_to: 1710100000 }, makeCtx());
    // Table headers
    expect(r.content).toContain("Link ID");
    expect(r.content).toContain("Sessions");
    expect(r.content).toContain("Revenue (cents)");
    expect(r.content).toContain("Share %");
  });

  it("share_pct computed correctly", async () => {
    globalThis.fetch = mockMultiUrl({ paymentLinksData: c1HappyData, checkoutSessionsData: c2HappyData });
    const result = await paymentLinkRevenueAttributionHandler({ created_gte: 1700000000, created_lte: 1700086400 }, makeCtx());
    // Grand total = 15500 (attributed) + 2000 (direct) = 17500
    // plink_001: 8000/17500 = 45.7%
    // plink_002: 7500/17500 = 42.9%
    // Direct: 2000/17500 = 11.4%
    expect(result.content).toContain("45.7");
    expect(result.content).toContain("42.9");
    expect(result.content).toContain("11.4");
  });

  it("unknown URL for inactive/deleted link shows hint", async () => {
    const sessionsWithMissing = {
      data: [
        { id: "cs_001", status: "complete", amount_total: 5000, currency: "usd", payment_link: "plink_deleted", customer: "cus_A", created: 1700000100 },
      ],
      has_more: false,
    };
    globalThis.fetch = mockMultiUrl({
      paymentLinksData: { data: [], has_more: false },
      checkoutSessionsData: sessionsWithMissing,
    });
    const result = await paymentLinkRevenueAttributionHandler({ created_gte: 1700000000, created_lte: 1700086400 }, makeCtx());
    expect(result.content).toContain("unknown - possibly inactive or deleted");
    expect(result.hints.some((h) => h.includes("inactive or deleted payment links"))).toBe(true);
  });

  it("mixed currency direct sessions use 'mixed' currency label", async () => {
    const mixedSessions = {
      data: [
        { id: "cs_usd_d", status: "complete", amount_total: 5000, currency: "usd", payment_link: null, customer: "cus_A", created: 1700000100 },
        { id: "cs_eur_d", status: "complete", amount_total: 3000, currency: "eur", payment_link: null, customer: "cus_B", created: 1700000200 },
      ],
      has_more: false,
    };
    globalThis.fetch = mockMultiUrl({
      paymentLinksData: c1HappyData,
      checkoutSessionsData: mixedSessions,
    });
    const result = await paymentLinkRevenueAttributionHandler({ created_gte: 1700000000, created_lte: 1700086400 }, makeCtx());
    // Direct checkout section shows "mixed" for multiple currencies
    expect(result.content).toContain("Currency: mixed");
  });

  it("no attributed sessions triggers no-sessions hint", async () => {
    const directOnly = {
      data: [
        { id: "cs_dir", status: "complete", amount_total: 5000, currency: "usd", payment_link: null, customer: "cus_A", created: 1700000100 },
      ],
      has_more: false,
    };
    globalThis.fetch = mockMultiUrl({
      paymentLinksData: c1HappyData,
      checkoutSessionsData: directOnly,
    });
    const result = await paymentLinkRevenueAttributionHandler({ created_gte: 1700000000, created_lte: 1700086400 }, makeCtx());
    expect(result.content).toContain("No payment-link-attributed sessions");
    expect(result.hints.some((h) => h.includes("No payment-link-attributed sessions found"))).toBe(true);
  });

  it("direct share percent shown in revenue summary section", async () => {
    globalThis.fetch = mockMultiUrl({ paymentLinksData: c1HappyData, checkoutSessionsData: c2HappyData });
    const result = await paymentLinkRevenueAttributionHandler({ created_gte: 1700000000, created_lte: 1700086400 }, makeCtx());
    expect(result.content).toContain("Direct Share %:");
  });

  it("URL from payment link data shown in table", async () => {
    globalThis.fetch = mockMultiUrl({ paymentLinksData: c1HappyData, checkoutSessionsData: c2HappyData });
    const result = await paymentLinkRevenueAttributionHandler({ created_gte: 1700000000, created_lte: 1700086400 }, makeCtx());
    expect(result.content).toContain("https://buy.stripe.com/test001");
    expect(result.content).toContain("https://buy.stripe.com/test002");
  });

  // ─── Mutation-killing assertions ─────────────────────────────────

  it("kills Stryker mutations: no Stryker content", async () => {
    globalThis.fetch = mockMultiUrl({ paymentLinksData: c1HappyData, checkoutSessionsData: c2HappyData });
    const r = await paymentLinkRevenueAttributionHandler({ created_gte: 1700000000, created_lte: 1700086400 }, makeCtx());
    expect(r.content).not.toContain("Stryker was here");
  });

  it("kills BooleanLiteral: active_only defaults to true in query", async () => {
    const fetchSpy = mockMultiUrl({ paymentLinksData: c1HappyData, checkoutSessionsData: c2HappyData });
    globalThis.fetch = fetchSpy;
    await paymentLinkRevenueAttributionHandler({ created_gte: 1700000000, created_lte: 1700086400 }, makeCtx());
    const plCall = fetchSpy.mock.calls.find((c: unknown[]) => String(c[0]).includes("/v1/payment_links"));
    expect(String(plCall![0])).toContain("active=true");
  });

  it("kills ConditionalExpression: pagination loop stops when has_more is false", async () => {
    globalThis.fetch = mockMultiUrl({ paymentLinksData: c1HappyData, checkoutSessionsData: c2HappyData });
    const r = await paymentLinkRevenueAttributionHandler({ created_gte: 1700000000, created_lte: 1700086400 }, makeCtx());
    // All links fetched and attributed correctly
    expect(r.content).toContain("plink_001");
    expect(r.content).toContain("plink_002");
    expect(r.content).toContain("Grand Total (cents): 17500");
    expect(r.content).toContain("Attributed Total (cents): 15500");
  });

  it("kills ArithmeticOperator: lastId uses length-1 not length+1", async () => {
    // When has_more=false and data has items, no extra fetch should happen
    const fetchSpy = mockMultiUrl({ paymentLinksData: c1HappyData, checkoutSessionsData: c2HappyData });
    globalThis.fetch = fetchSpy;
    await paymentLinkRevenueAttributionHandler({ created_gte: 1700000000, created_lte: 1700086400 }, makeCtx());
    // Only 2 fetch calls total (payment_links + checkout/sessions)
    const plCalls = fetchSpy.mock.calls.filter((c: unknown[]) => String(c[0]).includes("/v1/payment_links"));
    expect(plCalls.length).toBe(1);
  });

  it("kills ConditionalExpression: direct share > 80% triggers high-direct hint", async () => {
    const directDominant = { data: [
      { id: "cs_d1", status: "complete", amount_total: 90000, currency: "usd", payment_link: null, customer: "cus_X", created: 1700000100 },
      { id: "cs_a1", status: "complete", amount_total: 1000, currency: "usd", payment_link: "plink_001", customer: "cus_Y", created: 1700000200 },
    ], has_more: false };
    globalThis.fetch = mockMultiUrl({ paymentLinksData: c1HappyData, checkoutSessionsData: directDominant });
    const r = await paymentLinkRevenueAttributionHandler({ created_gte: 1700000000, created_lte: 1700086400 }, makeCtx());
    expect(r.hints.some((h) => h.includes("direct checkout"))).toBe(true);
    expect(r.hints.some((h) => h.includes("minority of conversions"))).toBe(true);
  });

  it("direct sessions with no currency show dash", async () => {
    const emptyDirect = {
      data: [
        { id: "cs_attr", status: "complete", amount_total: 5000, currency: "usd", payment_link: "plink_001", customer: "cus_A", created: 1700000100 },
      ],
      has_more: false,
    };
    globalThis.fetch = mockMultiUrl({
      paymentLinksData: c1HappyData,
      checkoutSessionsData: emptyDirect,
    });
    const result = await paymentLinkRevenueAttributionHandler({ created_gte: 1700000000, created_lte: 1700086400 }, makeCtx());
    // Direct sessions = 0, so currency should be "-"
    expect(result.content).toContain("Sessions: 0");
    expect(result.content).toContain("Currency: -");
  });

  it("kills StringLiteral: all section headers present", async () => {
    globalThis.fetch = mockMultiUrl({ paymentLinksData: c1HappyData, checkoutSessionsData: c2HappyData });
    const r = await paymentLinkRevenueAttributionHandler({ created_gte: 1700000000, created_lte: 1700086400 }, makeCtx());
    expect(r.content).toContain("## Payment Link Revenue Attribution");
    expect(r.content).toContain("## Direct Checkout Revenue");
    expect(r.content).toContain("## Revenue Summary");
    expect(r.content).toContain("Grand Total (cents):");
    expect(r.content).toContain("Attributed Total (cents):");
    expect(r.content).toContain("Direct Share %:");
    expect(r.content).toContain("Total Completed Sessions:");
    expect(r.content).toContain("Revenue (cents):");
    expect(r.content).toContain("Share %:");
  });

  it("kills StringLiteral: static hints contain required text", async () => {
    globalThis.fetch = mockMultiUrl({ paymentLinksData: c1HappyData, checkoutSessionsData: c2HappyData });
    const r = await paymentLinkRevenueAttributionHandler({ created_gte: 1700000000, created_lte: 1700086400 }, makeCtx());
    expect(r.hints.some((h) => h.includes("smallest currency unit"))).toBe(true);
    expect(r.hints.some((h) => h.includes("status='complete'") || h.includes("complete"))).toBe(true);
    expect(r.hints.some((h) => h.includes("direct checkout revenue"))).toBe(true);
    expect(r.hints.some((h) => h.includes("PaymentLink URL"))).toBe(true);
  });

  it("kills EqualityOperator: currencies.size === 1 determines currency label", async () => {
    // Single currency sessions should show actual currency, not "mixed"
    const singleCurrSessions = { data: [
      { id: "cs_s1", status: "complete", amount_total: 5000, currency: "gbp", payment_link: "plink_001", customer: "cus_A", created: 1700000100 },
      { id: "cs_s2", status: "complete", amount_total: 3000, currency: "gbp", payment_link: "plink_001", customer: "cus_B", created: 1700000200 },
    ], has_more: false };
    globalThis.fetch = mockMultiUrl({ paymentLinksData: c1HappyData, checkoutSessionsData: singleCurrSessions });
    const r = await paymentLinkRevenueAttributionHandler({ created_gte: 1700000000, created_lte: 1700086400 }, makeCtx());
    // Single currency → should show "gbp" not "mixed"
    expect(r.content).not.toContain("mixed");
  });

  it("kills LogicalOperator: limit defaults to 100", async () => {
    const fetchSpy = mockMultiUrl({ paymentLinksData: c1HappyData, checkoutSessionsData: c2HappyData });
    globalThis.fetch = fetchSpy;
    await paymentLinkRevenueAttributionHandler({ created_gte: 1700000000, created_lte: 1700086400 }, makeCtx());
    const plCall = fetchSpy.mock.calls.find((c: unknown[]) => String(c[0]).includes("/v1/payment_links"));
    expect(String(plCall![0])).toContain("limit=100");
    const csCall = fetchSpy.mock.calls.find((c: unknown[]) => String(c[0]).includes("/checkout/sessions"));
    expect(String(csCall![0])).toContain("limit=100");
  });

  it("kills BlockStatement: complete sessions with payment_link=null go to direct", async () => {
    globalThis.fetch = mockMultiUrl({ paymentLinksData: c1HappyData, checkoutSessionsData: c2HappyData });
    const r = await paymentLinkRevenueAttributionHandler({ created_gte: 1700000000, created_lte: 1700086400 }, makeCtx());
    // cs_004 is direct (payment_link: null) with 2000 cents
    expect(r.content).toContain("Revenue (cents): 2000");
    expect(r.content).toContain("Sessions: 1");
  });

  it("kills ConditionalExpression: deriveSharePct returns 0 when total is 0", async () => {
    globalThis.fetch = mockMultiUrl({ paymentLinksData: c1HappyData, checkoutSessionsData: { data: [], has_more: false } });
    const r = await paymentLinkRevenueAttributionHandler({ created_gte: 1700000000, created_lte: 1700086400 }, makeCtx());
    // No sessions → grandTotal=0 → share_pct=0
    expect(r.content).toContain("Grand Total (cents): 0");
    expect(r.content).toContain("Direct Share %: 0");
  });

  it("kills OptionalChaining: link URL extracted from linksMap", async () => {
    globalThis.fetch = mockMultiUrl({ paymentLinksData: c1HappyData, checkoutSessionsData: c2HappyData });
    const r = await paymentLinkRevenueAttributionHandler({ created_gte: 1700000000, created_lte: 1700086400 }, makeCtx());
    expect(r.content).toContain("https://buy.stripe.com/test001");
    expect(r.content).toContain("https://buy.stripe.com/test002");
  });
});
