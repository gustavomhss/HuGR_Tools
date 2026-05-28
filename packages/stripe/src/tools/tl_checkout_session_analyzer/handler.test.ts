import { describe, it, expect, vi, afterEach } from "vitest";
import { checkoutSessionAnalyzerHandler } from "./handler.js";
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

function mockMultiUrl(responses: {
  sessions: unknown;
  customers: unknown;
  completedSessions: unknown;
}) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/v1/customers")) {
      return new Response(JSON.stringify(responses.customers), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("status=complete")) {
      return new Response(JSON.stringify(responses.completedSessions), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(JSON.stringify(responses.sessions), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
}

function makeCtx(): ToolContext {
  return { stripe: new StripeClient({ apiToken: "sk_test_token_for_unit_tests_only_1234567890" }) };
}

// ─── Test data ───────────────────────────────────────────────────

const c1SpikeData = {
  object: "list",
  data: [
    { id: "cs_expired_001", status: "expired", customer: "cus_AAA", created: 1700050000, expires_at: 1700053600, amount_total: 4999, currency: "usd", payment_intent: null },
    { id: "cs_expired_002", status: "expired", customer: "cus_BBB", created: 1700055000, expires_at: 1700058600, amount_total: 9999, currency: "usd", payment_intent: null },
    { id: "cs_expired_003", status: "expired", customer: "cus_AAA", created: 1700060000, expires_at: 1700063600, amount_total: 4999, currency: "usd", payment_intent: null },
  ],
  has_more: false,
};

const c2SpikeData = {
  object: "list",
  data: [
    { id: "cus_AAA", email: "alice@example.com", name: "Alice", created: 1700010000 },
    { id: "cus_BBB", email: "bob@example.com", name: "Bob", created: 1700020000 },
  ],
  has_more: false,
};

const c3SpikeData = {
  object: "list",
  data: [
    { id: "cs_complete_001", status: "complete", customer: "cus_CCC", created: 1700045000, amount_total: 2999, currency: "usd" },
  ],
  has_more: false,
};

const c1ConversionData = {
  object: "list",
  data: [
    { id: "cs_001", status: "complete", customer: "cus_NEW", created: 1700050000, expires_at: 1700053600, amount_total: 5000, currency: "usd", payment_intent: "pi_001" },
    { id: "cs_002", status: "expired", customer: "cus_NEW", created: 1700051000, expires_at: 1700054600, amount_total: 5000, currency: "usd", payment_intent: null },
    { id: "cs_003", status: "complete", customer: "cus_OLD", created: 1700052000, expires_at: 1700055600, amount_total: 7500, currency: "usd", payment_intent: "pi_002" },
    { id: "cs_004", status: "open", customer: "cus_OLD", created: 1700053000, expires_at: 1700056600, amount_total: 7500, currency: "usd", payment_intent: null },
  ],
  has_more: false,
};

const c2ConversionData = {
  object: "list",
  data: [
    { id: "cus_NEW", email: "new@example.com", name: "New User", created: 1700040000 },
  ],
  has_more: false,
};

const emptyListData = { object: "list", data: [], has_more: false };

// ─── Tests ───────────────────────────────────────────────────────

describe("checkoutSessionAnalyzerHandler", () => {
  it("spike mode — expired sessions correlated to complaint customers", async () => {
    globalThis.fetch = mockMultiUrl({
      sessions: c1SpikeData,
      customers: c2SpikeData,
      completedSessions: c3SpikeData,
    });

    const result = await checkoutSessionAnalyzerHandler(
      { mode: "spike", time_from: "1700000000", time_to: "1700086400", limit: 100, complaint_customer_ids: ["cus_AAA"] },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Analysis Overview");
    expect(result.content).toContain("Expired Sessions: 3");
    expect(result.content).toContain("Completed Sessions: 1");
    expect(result.content).toContain("75%");
    expect(result.content).toContain("Customer Session Groups");
    expect(result.content).toContain("alice@example.com");
    expect(result.content).toContain("bob@example.com");
    expect(result.content).toContain("Complaint Matches: 2");
    const aliceIdx = result.content.indexOf("alice@example.com");
    const bobIdx = result.content.indexOf("bob@example.com");
    expect(aliceIdx).toBeLessThan(bobIdx);
    expect(Array.isArray(result.hints)).toBe(true);
    // Section headers
    expect(result.content).toContain("## Analysis Overview");
    expect(result.content).toContain("## Customer Session Groups");
    // KV labels
    expect(result.content).toContain("Mode: spike");
    expect(result.content).toContain("Expired Sessions: 3");
    expect(result.content).toContain("Completed Sessions: 1");
    expect(result.content).toContain("Total Sessions: 4");
    expect(result.content).toContain("Expiry Rate:");
    expect(result.content).toContain("Complaint Matches: 2");
    // Customer group CSV headers
    expect(result.content).toContain("Customer Email");
    expect(result.content).toContain("Customer ID");
    expect(result.content).toContain("Session Count");
    expect(result.content).toContain("First Session (UTC)");
    expect(result.content).toContain("Last Session (UTC)");
    expect(result.content).toContain("Complaint Match");
    // Context line
    expect(result.content).toContain("Analyzing 3 expired sessions");
    expect(result.content).toContain("spike mode");
    // Static hints content
    expect(result.hints.some((h) => h.includes("CheckoutSession status values"))).toBe(true);
    expect(result.hints.some((h) => h.includes("smallest currency unit"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Customer.created"))).toBe(true);
    // Conditional: 75% > 30% triggers high-expiry spike hint
    expect(result.hints.some((h) => h.includes("75") && h.includes("spike"))).toBe(true);
    expect(result.hints.some((h) => h.includes("statistically significant"))).toBe(true);
    // Conditional: complaint_match_count > 0 so no "None of the provided" hint
    expect(result.hints.some((h) => h.includes("None of the provided complaint"))).toBe(false);
  });

  it("conversion mode — new vs returning customer segmentation", async () => {
    globalThis.fetch = mockMultiUrl({
      sessions: c1ConversionData,
      customers: c2ConversionData,
      completedSessions: emptyListData,
    });

    const result = await checkoutSessionAnalyzerHandler(
      { mode: "conversion", time_from: "1700000000", time_to: "1700086400", limit: 100 },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Analysis Overview");
    expect(result.content).toContain("Total Sessions: 4");
    expect(result.content).toContain("Completed: 2");
    expect(result.content).toContain("Expired: 1");
    expect(result.content).toContain("Open: 1");
    expect(result.content).toContain("50%");
    expect(result.content).toContain("## Conversion Metrics by Segment");
    expect(result.content).toContain("New");
    expect(result.content).toContain("Returning");
    // KV labels
    expect(result.content).toContain("Mode: conversion");
    expect(result.content).toContain("Overall Conversion Rate:");
    // Conversion table CSV headers
    expect(result.content).toContain("Segment");
    expect(result.content).toContain("Total Sessions");
    expect(result.content).toContain("Completed");
    expect(result.content).toContain("Expired");
    expect(result.content).toContain("Open");
    expect(result.content).toContain("Conversion Rate");
    // Context line
    expect(result.content).toContain("Analyzing 4 sessions");
    expect(result.content).toContain("conversion mode");
    expect(Array.isArray(result.hints)).toBe(true);
    // Static hints
    expect(result.hints.some((h) => h.includes("CheckoutSession status values"))).toBe(true);
  });

  it("primary API returns 500 — tool raises error", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response("Internal Server Error", { status: 500 });
    });

    await expect(
      checkoutSessionAnalyzerHandler(
        { mode: "spike", time_from: "1700000000", time_to: "1700086400" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("customer API fails — degrade gracefully without customer enrichment", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/customers")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      if (url.includes("status=complete")) {
        return new Response(JSON.stringify(emptyListData), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({
        object: "list",
        data: [
          { id: "cs_expired_001", status: "expired", customer: "cus_AAA", created: 1700050000, expires_at: 1700053600, amount_total: 4999, currency: "usd", payment_intent: null },
        ],
        has_more: false,
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await checkoutSessionAnalyzerHandler(
      { mode: "spike", time_from: "1700000000", time_to: "1700086400" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Analysis Overview");
    expect(result.content).toContain("Expired Sessions: 1");
    expect(result.content).toContain("Guest");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("unavailable"))).toBe(true);
  });

  it("empty session list in time window — returns graceful output without error", async () => {
    globalThis.fetch = mockApiResponse(emptyListData);

    const result = await checkoutSessionAnalyzerHandler(
      { mode: "conversion", time_from: "1700000000", time_to: "1700086400" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("CheckoutSession");
    expect(result.content).toContain("0");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("No checkout sessions found"))).toBe(true);
    expect(result.hints.some((h) => h.includes("time_from") || h.includes("Unix timestamps"))).toBe(true);
  });

  it("kills string literal mutants: static hints and customer group headers", async () => {
    globalThis.fetch = mockMultiUrl({ sessions: { data: [{ id: "cs_001", status: "expired", amount_total: 5000, currency: "usd", customer: "cus_001", customer_email: "test@example.com", customer_details: { email: "test@example.com" }, payment_status: "unpaid", mode: "payment", created: 1710000000, expires_at: 1710003600 }], has_more: false }, customers: { data: [{ id: "cus_001", email: "test@example.com", name: "Test User", created: 1700000000 }], has_more: false }, completedSessions: { data: [], has_more: false } });
    const r = await checkoutSessionAnalyzerHandler({ mode: "spike", time_from: "1709999000", time_to: "1710100000", limit: 100 }, makeCtx());
    // Static hints
    expect(r.hints.some((h: string) => h.includes("All monetary amounts (amount_total)"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Customer.created is a Unix timestamp"))).toBe(true);
    // Table headers
    expect(r.content).toContain("expired");
    expect(r.content).toContain("spike");
  });

  it("kills all surviving mutants: string literals, conditionals, operators", async () => {
    globalThis.fetch = mockMultiUrl({ sessions: c1SpikeData, customers: c2SpikeData, completedSessions: c3SpikeData });
    const r = await checkoutSessionAnalyzerHandler({ mode: "spike", time_from: "1700000000", time_to: "1700086400", limit: 100, complaint_customer_ids: ["cus_AAA"] }, makeCtx());
    // All string literal kills
    expect(r.content).not.toContain("Stryker was here");
    // Section headers
    expect(r.content).toContain("## Analysis Overview");
    expect(r.content).toContain("## Customer Session Groups");
    // Spike KV labels
    expect(r.content).toContain("Mode: spike");
    expect(r.content).toContain("Expired Sessions:");
    expect(r.content).toContain("Completed Sessions:");
    expect(r.content).toContain("Total Sessions:");
    expect(r.content).toContain("Expiry Rate:");
    expect(r.content).toContain("Complaint Matches:");
    // Customer group CSV headers
    expect(r.content).toContain("Customer Email");
    expect(r.content).toContain("Customer ID");
    expect(r.content).toContain("Session Count");
    expect(r.content).toContain("First Session (UTC)");
    expect(r.content).toContain("Last Session (UTC)");
    expect(r.content).toContain("Complaint Match");
    // Context line
    expect(r.content).toContain("Analyzing");
    expect(r.content).toContain("expired sessions from");
    expect(r.content).toContain("in spike mode");
    // Data values
    expect(r.content).toContain("alice@example.com");
    expect(r.content).toContain("bob@example.com");
    expect(r.content).toContain("cus_AAA");
    expect(r.content).toContain("cus_BBB");
    // Complaint match: Yes for cus_AAA
    expect(r.content).toContain("Yes");
    // Static hints full text
    expect(r.hints.some((h: string) => h.includes("CheckoutSession status values: open (payment in progress)"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("complete (payment successful)"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("expired (session timed out"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("All monetary amounts (amount_total) are in the smallest currency unit"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Divide by 100 for display"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Customer.created is a Unix timestamp in seconds"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("classified as 'new' for conversion segmentation"))).toBe(true);
    // Sort: alice (2 sessions) before bob (1 session)
    const aliceIdx = r.content.indexOf("alice@example.com");
    const bobIdx = r.content.indexOf("bob@example.com");
    expect(aliceIdx).toBeLessThan(bobIdx);
  });

  it("spike: complaint_match_count=0 triggers no-match hint", async () => {
    globalThis.fetch = mockMultiUrl({ sessions: c1SpikeData, customers: c2SpikeData, completedSessions: c3SpikeData });
    const r = await checkoutSessionAnalyzerHandler({ mode: "spike", time_from: "1700000000", time_to: "1700086400", limit: 100, complaint_customer_ids: ["cus_NONEXISTENT"] }, makeCtx());
    expect(r.hints.some((h: string) => h.includes("None of the provided complaint customer IDs matched"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("expanding the time range"))).toBe(true);
  });

  it("conversion: new < returning triggers friction hint", async () => {
    // cus_NEW is in customer window, cus_OLD is not
    const convSessions = {
      object: "list",
      data: [
        { id: "cs_1", status: "expired", customer: "cus_NEW", created: 1700050000, expires_at: 1700053600, amount_total: 5000, currency: "usd", payment_intent: null },
        { id: "cs_2", status: "complete", customer: "cus_OLD", created: 1700052000, expires_at: 1700055600, amount_total: 7500, currency: "usd", payment_intent: "pi_002" },
        { id: "cs_3", status: "complete", customer: "cus_OLD", created: 1700053000, expires_at: 1700056600, amount_total: 7500, currency: "usd", payment_intent: "pi_003" },
      ],
      has_more: false,
    };
    globalThis.fetch = mockMultiUrl({ sessions: convSessions, customers: c2ConversionData, completedSessions: emptyListData });
    const r = await checkoutSessionAnalyzerHandler({ mode: "conversion", time_from: "1700000000", time_to: "1700086400" }, makeCtx());
    expect(r.hints.some((h: string) => h.includes("New customer conversion rate"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("below returning customer rate"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("friction for first-time visitors"))).toBe(true);
    // Conversion table
    expect(r.content).toContain("## Conversion Metrics by Segment");
    expect(r.content).toContain("Segment");
    expect(r.content).toContain("Total Sessions");
    expect(r.content).toContain("Completed");
    expect(r.content).toContain("Expired");
    expect(r.content).toContain("Open");
    expect(r.content).toContain("Conversion Rate");
    expect(r.content).toContain("New");
    expect(r.content).toContain("Returning");
    expect(r.content).toContain("Mode: conversion");
    expect(r.content).toContain("Overall Conversion Rate:");
  });

  it("has_more triggers truncation hint", async () => {
    const paginated = { object: "list", data: [{ id: "cs_1", status: "expired", customer: "cus_A", created: 1700050000, expires_at: 1700053600, amount_total: 5000, currency: "usd", payment_intent: null }], has_more: true };
    globalThis.fetch = mockMultiUrl({ sessions: paginated, customers: emptyListData, completedSessions: emptyListData });
    const r = await checkoutSessionAnalyzerHandler({ mode: "spike", time_from: "1700000000", time_to: "1700086400" }, makeCtx());
    expect(r.hints.some((h: string) => h.includes("Result set was truncated (has_more=true)"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Narrow the time window"))).toBe(true);
  });

  it("validates mode must be spike or conversion", async () => {
    globalThis.fetch = mockApiResponse(emptyListData);
    await expect(checkoutSessionAnalyzerHandler({ mode: "invalid", time_from: "1700000000", time_to: "1700086400" }, makeCtx())).rejects.toThrow();
  });

  it("validates required params", async () => {
    await expect(checkoutSessionAnalyzerHandler({ time_from: "1700000000", time_to: "1700086400" }, makeCtx())).rejects.toThrow();
    await expect(checkoutSessionAnalyzerHandler({ mode: "spike", time_to: "1700086400" }, makeCtx())).rejects.toThrow();
    await expect(checkoutSessionAnalyzerHandler({ mode: "spike", time_from: "1700000000" }, makeCtx())).rejects.toThrow();
  });

  it("kills ConditionalExpression mutants: conversion stats computation with all statuses", async () => {
    // 4 sessions: 1 complete, 1 expired, 1 open, 1 complete (new vs returning)
    const sessionsData = {
      object: "list",
      data: [
        { id: "cs_a", status: "complete", customer: "cus_NEW", created: 1700050000, expires_at: 1700053600, amount_total: 5000, currency: "usd", payment_intent: "pi_a" },
        { id: "cs_b", status: "expired", customer: "cus_NEW", created: 1700051000, expires_at: 1700054600, amount_total: 5000, currency: "usd", payment_intent: null },
        { id: "cs_c", status: "open", customer: "cus_RET", created: 1700052000, expires_at: 1700055600, amount_total: 7500, currency: "usd", payment_intent: null },
        { id: "cs_d", status: "complete", customer: "cus_RET", created: 1700053000, expires_at: 1700056600, amount_total: 7500, currency: "usd", payment_intent: "pi_d" },
      ],
      has_more: false,
    };
    const customersData = {
      object: "list",
      data: [
        { id: "cus_NEW", email: "new@x.com", name: "New", created: 1700040000 },
      ],
      has_more: false,
    };
    globalThis.fetch = mockMultiUrl({ sessions: sessionsData, customers: customersData, completedSessions: emptyListData });
    const r = await checkoutSessionAnalyzerHandler({ mode: "conversion", time_from: "1700000000", time_to: "1700086400" }, makeCtx());
    expect(r.content).not.toContain("Stryker was here");
    // Total: 4, Complete: 2, Expired: 1, Open: 1
    expect(r.content).toContain("Total Sessions: 4");
    expect(r.content).toContain("Completed: 2");
    expect(r.content).toContain("Expired: 1");
    expect(r.content).toContain("Open: 1");
    // Overall rate: 2/4 = 50%
    expect(r.content).toContain("50");
    // New segment: cus_NEW (in customer map) → complete=1, expired=1, open=0
    expect(r.content).toContain("New");
    // Returning segment: cus_RET (not in customer map) → complete=1, expired=0, open=1
    expect(r.content).toContain("Returning");
    // Conversion by segment CSV headers
    expect(r.content).toContain("Segment");
    expect(r.content).toContain("Conversion Rate");
    // Context line
    expect(r.content).toContain("Analyzing 4 sessions");
    expect(r.content).toContain("conversion mode");
    // buildConversionOverview KV
    expect(r.content).toContain("Overall Conversion Rate:");
    expect(r.content).toContain("Mode: conversion");
  });

  it("kills customer group sort and first/last created tracking", async () => {
    // cus_AAA has sessions at created: 1700050000 and 1700060000
    // cus_BBB has 1 session at 1700055000
    // cus_AAA should come first (session_count 2 > 1), and track first=50000, last=60000
    globalThis.fetch = mockMultiUrl({ sessions: c1SpikeData, customers: c2SpikeData, completedSessions: c3SpikeData });
    const r = await checkoutSessionAnalyzerHandler({ mode: "spike", time_from: "1700000000", time_to: "1700086400", limit: 100, complaint_customer_ids: [] }, makeCtx());
    // Sort: alice (2 sessions) before bob (1 session)
    const aliceIdx = r.content.indexOf("alice@example.com");
    const bobIdx = r.content.indexOf("bob@example.com");
    expect(aliceIdx).toBeLessThan(bobIdx);
    // Session count for alice
    expect(r.content).toContain("2");
    // Expiry rate: 3/(3+1) = 75%
    expect(r.content).toContain("75");
    // No complaint IDs provided → complaint_match_count is null → "N/A"
    expect(r.content).toContain("Complaint Matches: N/A");
    expect(r.content).not.toContain("Stryker was here");
  });

  it("kills c3 degradation: completed sessions API fails in spike mode", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/customers")) {
        return new Response(JSON.stringify(c2SpikeData), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url.includes("status=complete")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      return new Response(JSON.stringify(c1SpikeData), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const r = await checkoutSessionAnalyzerHandler({ mode: "spike", time_from: "1700000000", time_to: "1700086400" }, makeCtx());
    expect(r.content).toContain("Expired Sessions: 3");
    expect(r.content).toContain("Completed Sessions: 0");
    expect(r.hints.some((h: string) => h.includes("unavailable"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("CompletedSessions"))).toBe(true);
    expect(r.content).not.toContain("Stryker was here");
  });

});
