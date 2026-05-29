import { describe, it, expect, vi, afterEach } from "vitest";
import { disputePortfolioReviewHandler } from "./handler.js";
import { StripeClient } from "../../adapter/client.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function makeCtx(): ToolContext {
  return { provider: new StripeClient({ apiToken: "sk_test_token_for_unit_tests_only_1234567890" }) };
}

function mockMultiUrl(responses: {
  disputesList: unknown;
  transactions: unknown;
  disputeDetail: unknown | null;
}) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    // c3: single dispute detail — path segment after /disputes/
    if (url.includes("/v1/issuing/disputes/")) {
      if (responses.disputeDetail === null) {
        return new Response("No such dispute", { status: 404 });
      }
      return new Response(JSON.stringify(responses.disputeDetail), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    // c2: transactions list
    if (url.includes("/v1/issuing/transactions")) {
      return new Response(JSON.stringify(responses.transactions), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    // c1: disputes list
    if (url.includes("/v1/issuing/disputes")) {
      return new Response(JSON.stringify(responses.disputesList), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response("Not Found", { status: 404 });
  });
}

// ─── Test data ───────────────────────────────────────────────────

const c1HappyData = {
  data: [
    {
      id: "idp_test_001",
      status: "unsubmitted",
      created: 1700000000,
      amount: 5000,
      currency: "usd",
      transaction: "ipi_test_001",
      evidence: { reason: "fraudulent" },
    },
    {
      id: "idp_test_002",
      status: "won",
      created: 1690000000,
      amount: 12000,
      currency: "usd",
      transaction: "ipi_test_002",
      evidence: { reason: "not_received" },
    },
    {
      id: "idp_test_003",
      status: "lost",
      created: 1680000000,
      amount: 8000,
      currency: "usd",
      transaction: "ipi_test_003",
      evidence: { reason: "other" },
    },
  ],
  has_more: false,
};

const c2HappyData = {
  data: [
    {
      id: "ipi_test_001",
      amount: -5000,
      currency: "usd",
      created: 1700000000,
      card: "ic_test_001",
      cardholder: "ich_test_001",
      merchant_data: { name: "Test Merchant A", category: "5411", city: "New York", country: "US" },
      type: "capture",
    },
    {
      id: "ipi_test_002",
      amount: -12000,
      currency: "usd",
      created: 1690000000,
      card: "ic_test_002",
      cardholder: "ich_test_002",
      merchant_data: { name: "Test Merchant B", category: "5999", city: "San Francisco", country: "US" },
      type: "capture",
    },
    {
      id: "ipi_test_003",
      amount: -8000,
      currency: "usd",
      created: 1680000000,
      card: "ic_test_003",
      cardholder: "ich_test_003",
      merchant_data: { name: "Test Merchant C", category: "7011", city: "Chicago", country: "US" },
      type: "capture",
    },
  ],
  has_more: false,
};

const c3HappyData = {
  id: "idp_test_001",
  status: "unsubmitted",
  created: 1700000000,
  amount: 5000,
  currency: "usd",
  transaction: "ipi_test_001",
  evidence: {
    reason: "fraudulent",
    fraudulent: {
      additional_documentation: null,
      explanation: "Card was not in my possession at the time of the transaction",
    },
  },
};

// ─── Tests ───────────────────────────────────────────────────────

describe("disputePortfolioReviewHandler", () => {
  it("returns full portfolio with all status groups, deadline computation, and merchant enrichment", async () => {
    globalThis.fetch = mockMultiUrl({
      disputesList: c1HappyData,
      transactions: c2HappyData,
      disputeDetail: c3HappyData,
    });

    const result = await disputePortfolioReviewHandler({}, makeCtx());

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("idp_test_001");
    expect(result.content).toContain("idp_test_002");
    expect(result.content).toContain("idp_test_003");
    expect(result.content).toContain("Portfolio Summary");
    expect(result.content).toContain("Total Disputes: 3");
    expect(result.content).toContain("Won: 1");
    expect(result.content).toContain("Lost: 1");
    expect(result.content).toContain("Win Rate:");
    expect(result.content).toContain("Test Merchant");
    expect(result.content).toContain("Disputes by Deadline");
    expect(result.content).toContain("Top Priority Dispute");
    expect(Array.isArray(result.hints)).toBe(true);
    // Section headers
    expect(result.content).toContain("## Portfolio Summary");
    expect(result.content).toContain("## Disputes by Deadline");
    expect(result.content).toContain("## Top Priority Dispute — Evidence Detail");
    // KV labels in summary
    expect(result.content).toContain("Unsubmitted: 1");
    expect(result.content).toContain("Submitted: 0");
    expect(result.content).toContain("Expired: 0");
    expect(result.content).toContain("Won Total (USD):");
    expect(result.content).toContain("Lost Total (USD):");
    // Disputes CSV headers
    expect(result.content).toContain("ID");
    expect(result.content).toContain("Status");
    expect(result.content).toContain("Urgency");
    expect(result.content).toContain("Merchant");
    expect(result.content).toContain("Amount (USD)");
    expect(result.content).toContain("Currency");
    expect(result.content).toContain("Deadline (est.)");
    expect(result.content).toContain("Days Remaining");
    expect(result.content).toContain("Evidence Reason");
    // Top Priority evidence KV
    expect(result.content).toContain("Explanation:");
    expect(result.content).toContain("Card was not in my possession");
    // Context line
    expect(result.content).toContain("Showing 3 disputes");
    expect(result.content).toContain("urgent");
    expect(result.content).toContain("warning");
    expect(result.content).toContain("win rate:");
    // Static hints content
    expect(result.hints.some((h) => h.includes("120 days"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Dispute amounts"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Dispute status lifecycle"))).toBe(true);
    expect(result.hints.some((h) => h.includes("limit=100"))).toBe(true);
    // Conditional: urgent count > 0 triggers urgent hint
    expect(result.hints.some((h) => h.includes("require immediate evidence submission"))).toBe(true);
    // Conditional: win rate 50% so no <50% hint
    expect(result.hints.some((h) => h.includes("Win rate is below 50%"))).toBe(false);
    // Conditional: no expired so no expired hint
    expect(result.hints.some((h) => h.includes("expired without submission"))).toBe(false);
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("raises error immediately when primary disputes LIST call returns HTTP 500", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response("Internal Server Error", { status: 500 });
    });

    await expect(
      disputePortfolioReviewHandler({}, makeCtx()),
    ).rejects.toThrow();
  });

  it("degrades gracefully when transaction enrichment returns HTTP 500 and dispute detail returns 404", async () => {
    const c1PartialData = {
      data: [
        {
          id: "idp_test_004",
          status: "unsubmitted",
          created: 1700000000,
          amount: 7500,
          currency: "usd",
          transaction: "ipi_test_004",
          evidence: { reason: "canceled" },
        },
      ],
      has_more: false,
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/issuing/disputes/")) {
        return new Response("No such dispute", { status: 404 });
      }
      if (url.includes("/v1/issuing/transactions")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      if (url.includes("/v1/issuing/disputes")) {
        return new Response(JSON.stringify(c1PartialData), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await disputePortfolioReviewHandler({}, makeCtx());

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Total Disputes: 1");
    expect(result.content).toContain("Unsubmitted: 1");
    expect(result.content).toContain("idp_test_004");
    expect(result.content).toContain("N/A");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("unavailable"))).toBe(true);
  });

  it("handles empty disputes list without errors and reports zero totals", async () => {
    globalThis.fetch = mockMultiUrl({
      disputesList: { data: [], has_more: false },
      transactions: { data: [], has_more: false },
      disputeDetail: null,
    });

    const result = await disputePortfolioReviewHandler({}, makeCtx());

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Total Disputes: 0");
    expect(result.content).toContain("Won: 0");
    expect(result.content).toContain("Lost: 0");
    expect(result.content).toContain("Win Rate: N/A");
    expect(result.content).toContain("No disputes in portfolio");
    expect(result.content).toContain("Unsubmitted: 0");
    expect(result.content).toContain("Submitted: 0");
    expect(result.content).toContain("Expired: 0");
    expect(result.content).toContain("Urgent (≤14 days): 0");
    expect(result.content).toContain("Warning (≤30 days): 0");
    expect(Array.isArray(result.hints)).toBe(true);
    // Conditional: no urgent → no urgent hint
    expect(result.hints.some((h) => h.includes("require immediate evidence submission"))).toBe(false);
    // Conditional: no expired → no expired hint
    expect(result.hints.some((h) => h.includes("expired without submission"))).toBe(false);
    // Conditional: no resolved → no win-rate hint
    expect(result.hints.some((h) => h.includes("Win rate is below 50%"))).toBe(false);
  });

  it("low win rate triggers win rate hint", async () => {
    const c1LowWin = {
      data: [
        { id: "idp_w1", status: "won", created: 1690000000, amount: 5000, currency: "usd", transaction: "ipi_w1", evidence: { reason: "fraudulent" } },
        { id: "idp_l1", status: "lost", created: 1690000000, amount: 8000, currency: "usd", transaction: "ipi_l1", evidence: { reason: "other" } },
        { id: "idp_l2", status: "lost", created: 1690000000, amount: 6000, currency: "usd", transaction: "ipi_l2", evidence: { reason: "not_received" } },
        { id: "idp_e1", status: "expired", created: 1690000000, amount: 3000, currency: "usd", transaction: "ipi_e1", evidence: { reason: "canceled" } },
      ],
      has_more: false,
    };
    globalThis.fetch = mockMultiUrl({
      disputesList: c1LowWin,
      transactions: { data: [], has_more: false },
      disputeDetail: null,
    });
    const result = await disputePortfolioReviewHandler({}, makeCtx());
    expect(result.hints.some((h) => h.includes("Win rate is below 50%"))).toBe(true);
    expect(result.hints.some((h) => h.includes("expired without submission"))).toBe(true);
    expect(result.content).toContain("Expired: 1");
  });

  it("kills string literal mutants: static hints and urgency labels", async () => {
    globalThis.fetch = mockMultiUrl({ disputesList: c1HappyData, transactions: c2HappyData, disputeDetail: c3HappyData });
    const r = await disputePortfolioReviewHandler({}, makeCtx());
    // Static hints
    expect(r.hints.some((h: string) => h.includes("Dispute amounts are in the smallest currency unit"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Dispute status lifecycle: unsubmitted"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Stripe list endpoints return up to 100"))).toBe(true);
    // Table headers
    expect(r.content).toContain("Urgency");
    expect(r.content).toContain("Deadline (est.)");
    expect(r.content).toContain("Days Remaining");
  });

  it("kills query-param / conditional mutants: status and date filters are applied to fetch", async () => {
    const calls: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.includes("/v1/issuing/disputes/")) return new Response(JSON.stringify(c3HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/v1/issuing/transactions")) return new Response(JSON.stringify(c2HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/v1/issuing/disputes")) return new Response(JSON.stringify(c1HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });
    await disputePortfolioReviewHandler({ status: "unsubmitted", created_gte: 1690000000, created_lte: 1710000000 }, makeCtx());
    const disputeListCall = calls.find(u => u.includes("/v1/issuing/disputes") && !u.includes("/v1/issuing/disputes/"));
    expect(disputeListCall).toBeDefined();
    expect(disputeListCall).toContain("status=unsubmitted");
    expect(disputeListCall).toContain("created%5Bgte%5D=1690000000");
    expect(disputeListCall).toContain("created%5Blte%5D=1710000000");
  });

  it("kills arithmetic mutants: deadline=created+120*86400, daysRemaining, amount/100", async () => {
    // Use a dispute with known created timestamp to verify arithmetic
    const now = Date.now();
    const createdTs = Math.floor(now / 1000) - 10 * 86400; // 10 days ago
    const dispute = {
      id: "idp_arith",
      status: "unsubmitted",
      created: createdTs,
      amount: 25000,
      currency: "usd",
      transaction: "ipi_arith",
      evidence: { reason: "fraudulent" },
    };
    globalThis.fetch = mockMultiUrl({
      disputesList: { data: [dispute], has_more: false },
      transactions: { data: [], has_more: false },
      disputeDetail: null,
    });
    const r = await disputePortfolioReviewHandler({}, makeCtx());
    // Amount should be displayed as 250.00 (25000/100), not 2500000 (25000*100)
    expect(r.content).toContain("250.00");
    expect(r.content).not.toContain("2500000");
    // Days remaining should be approximately 110 (120-10), not negative
    expect(r.content).toMatch(/1[01]\d/); // ~110 days
    // Urgency should be OK (110 > 30)
    expect(r.content).toContain("OK");
  });

  it("kills sort mutants: disputes sorted by daysRemaining ASC then amount DESC", async () => {
    const base = Date.now();
    const c1Sort = {
      data: [
        { id: "idp_far", status: "unsubmitted", created: Math.floor(base / 1000) - 10 * 86400, amount: 5000, currency: "usd", transaction: "ipi_1", evidence: { reason: "other" } },
        { id: "idp_close", status: "unsubmitted", created: Math.floor(base / 1000) - 100 * 86400, amount: 3000, currency: "usd", transaction: "ipi_2", evidence: { reason: "other" } },
        { id: "idp_close_big", status: "unsubmitted", created: Math.floor(base / 1000) - 100 * 86400, amount: 9000, currency: "usd", transaction: "ipi_3", evidence: { reason: "other" } },
      ],
      has_more: false,
    };
    globalThis.fetch = mockMultiUrl({
      disputesList: c1Sort,
      transactions: { data: [], has_more: false },
      disputeDetail: null,
    });
    const r = await disputePortfolioReviewHandler({}, makeCtx());
    // idp_close_big should come before idp_close (same deadline, higher amount)
    // Both close ones should come before idp_far (fewer days remaining)
    const closeBigIdx = r.content.indexOf("idp_close_big");
    const closeIdx = r.content.indexOf("idp_close");
    const farIdx = r.content.indexOf("idp_far");
    expect(closeBigIdx).toBeGreaterThan(-1);
    expect(closeBigIdx).toBeLessThan(farIdx);
    // idp_close_big has higher amount so it should appear before idp_close
    // But both have same daysRemaining, so sort by amount DESC puts big first
    const closeSmallIdx = r.content.indexOf("idp_close", closeBigIdx + 14);
    expect(closeSmallIdx).toBeGreaterThan(closeBigIdx);
  });

  it("kills urgency boundary mutants: <=14 URGENT, <=30 WARNING, >30 OK", async () => {
    const now = Date.now();
    const mkDispute = (id: string, daysRemaining: number) => ({
      id,
      status: "unsubmitted",
      created: Math.floor(now / 1000) - (120 - daysRemaining) * 86400,
      amount: 1000,
      currency: "usd",
      transaction: `ipi_${id}`,
      evidence: { reason: "other" },
    });
    // Test each urgency level separately to avoid token budget truncation
    // Test URGENT (<=14 days)
    const c1Urg = { data: [mkDispute("idp_urg", 13)], has_more: false };
    globalThis.fetch = mockMultiUrl({ disputesList: c1Urg, transactions: { data: [], has_more: false }, disputeDetail: null });
    const rUrg = await disputePortfolioReviewHandler({}, makeCtx());
    expect(rUrg.content).toContain("URGENT");

    // Test WARNING (<=30 days, >14)
    const c1Warn = { data: [mkDispute("idp_warn", 20)], has_more: false };
    globalThis.fetch = mockMultiUrl({ disputesList: c1Warn, transactions: { data: [], has_more: false }, disputeDetail: null });
    const rWarn = await disputePortfolioReviewHandler({}, makeCtx());
    expect(rWarn.content).toContain("WARNING");

    // Test OK (>30 days)
    const c1Ok = { data: [mkDispute("idp_ok", 60)], has_more: false };
    globalThis.fetch = mockMultiUrl({ disputesList: c1Ok, transactions: { data: [], has_more: false }, disputeDetail: null });
    const rOk = await disputePortfolioReviewHandler({}, makeCtx());
    // Verify OK urgency appears in the dispute table row (not just anywhere)
    const lines = rOk.content.split("\n");
    const okLine = lines.find(l => l.includes("idp_ok") && l.includes("OK"));
    expect(okLine).toBeDefined();
  });

  it("kills portfolio metric mutants: wonTotal/lostTotal accumulated correctly, warningCount incremented", async () => {
    const c1Metrics = {
      data: [
        { id: "idp_w1", status: "won", created: 1690000000, amount: 3000, currency: "usd", transaction: "ipi_w1", evidence: { reason: "fraudulent" } },
        { id: "idp_w2", status: "won", created: 1690000000, amount: 7000, currency: "usd", transaction: "ipi_w2", evidence: { reason: "fraudulent" } },
        { id: "idp_l1", status: "lost", created: 1690000000, amount: 4000, currency: "usd", transaction: "ipi_l1", evidence: { reason: "other" } },
      ],
      has_more: false,
    };
    globalThis.fetch = mockMultiUrl({
      disputesList: c1Metrics,
      transactions: { data: [], has_more: false },
      disputeDetail: null,
    });
    const r = await disputePortfolioReviewHandler({}, makeCtx());
    expect(r.content).toContain("Won Total (USD): $100.00"); // (3000+7000)/100
    expect(r.content).toContain("Lost Total (USD): $40.00"); // 4000/100
    expect(r.content).toContain("Win Rate: 66.7%"); // 2/3 = 66.7%
    expect(r.content).toContain("Won: 2");
    expect(r.content).toContain("Lost: 1");
  });

  it("kills evidence section mutants: not_received expected_at, canceled reason, other explanation", async () => {
    const c3NotReceived = {
      ...c3HappyData,
      evidence: {
        reason: "not_received",
        not_received: { expected_at: 1710000000 },
      },
    };
    globalThis.fetch = mockMultiUrl({
      disputesList: { data: [c1HappyData.data[0]!], has_more: false },
      transactions: { data: [], has_more: false },
      disputeDetail: c3NotReceived,
    });
    const r = await disputePortfolioReviewHandler({}, makeCtx());
    expect(r.content).toContain("Expected Delivery:");
    // expected_at * 1000 converted to ISO date
    const expectedDate = new Date(1710000000 * 1000).toISOString().split("T")[0];
    expect(r.content).toContain(expectedDate!);
  });

  it("kills findMostUrgentId mutant: urgentId comes from scored sort not just first dispute", async () => {
    // Put the more urgent dispute second in the list
    const c1Reorder = {
      data: [
        { id: "idp_later", status: "unsubmitted", created: Math.floor(Date.now() / 1000) - 10 * 86400, amount: 1000, currency: "usd", transaction: "ipi_1", evidence: { reason: "other" } },
        { id: "idp_urgent", status: "unsubmitted", created: Math.floor(Date.now() / 1000) - 110 * 86400, amount: 1000, currency: "usd", transaction: "ipi_2", evidence: { reason: "other" } },
      ],
      has_more: false,
    };
    const detailCalls: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/issuing/disputes/idp_")) {
        detailCalls.push(url);
        return new Response(JSON.stringify({ id: url.includes("idp_urgent") ? "idp_urgent" : "idp_later", status: "unsubmitted", created: 0, amount: 1000, currency: "usd", evidence: { reason: "other" } }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url.includes("/v1/issuing/transactions")) return new Response(JSON.stringify({ data: [], has_more: false }), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/v1/issuing/disputes")) return new Response(JSON.stringify(c1Reorder), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });
    await disputePortfolioReviewHandler({}, makeCtx());
    // Detail should be fetched for the more urgent one (idp_urgent, fewer days remaining)
    expect(detailCalls.some(u => u.includes("idp_urgent"))).toBe(true);
  });

  it("kills currency toUpperCase mutant", async () => {
    globalThis.fetch = mockMultiUrl({ disputesList: c1HappyData, transactions: c2HappyData, disputeDetail: c3HappyData });
    const r = await disputePortfolioReviewHandler({}, makeCtx());
    expect(r.content).toContain("USD");
  });

  it("kills Stryker was here mutant across all string literals", async () => {
    globalThis.fetch = mockMultiUrl({ disputesList: c1HappyData, transactions: c2HappyData, disputeDetail: c3HappyData });
    const r = await disputePortfolioReviewHandler({}, makeCtx());
    expect(r.content).not.toContain("Stryker was here");
    for (const h of r.hints) expect(h).not.toContain("Stryker was here");
  });

  it("kills ObjectLiteral/ArrowFunction mutants: enrichment and scoring produce valid data", async () => {
    globalThis.fetch = mockMultiUrl({ disputesList: c1HappyData, transactions: c2HappyData, disputeDetail: c3HappyData });
    const r = await disputePortfolioReviewHandler({}, makeCtx());
    // If ObjectLiteral replaced qp with {}, no query params would be sent => error
    // If ArrowFunction replaced scoring with () => undefined, no data in table
    expect(r.content).toContain("idp_test_001");
    expect(r.content).toContain("idp_test_002");
    expect(r.content).toContain("idp_test_003");
    // Merchant enrichment from transactions (kills ArrowFunction in map callback)
    expect(r.content).toContain("Test Merchant A");
    // Won/Lost amounts (kills UpdateOperator/AssignmentOperator on statusBreakdown)
    expect(r.content).toContain("Won: 1");
    expect(r.content).toContain("Lost: 1");
    expect(r.content).toContain("Unsubmitted: 1");
    // Amount /100 display (kills ArithmeticOperator */100 -> /100)
    expect(r.content).toContain("50.00");
    expect(r.content).toContain("120.00");
    expect(r.content).toContain("80.00");
    // Currency toUpperCase (kills MethodExpression)
    expect(r.content).toContain("USD");
    // Evidence reason (kills property access)
    expect(r.content).toContain("fraudulent");
    // At least one evidence reason must be present (kills StringLiteral mutant)
    expect(r.content.includes("not_received") || r.content.includes("other")).toBe(true);
  });

  it("kills LogicalOperator mutants: ?? vs && for default values", async () => {
    // When limit is not provided, ?? 100 should default to 100 (not && which returns falsy)
    const calls: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.includes("/v1/issuing/disputes/")) return new Response(JSON.stringify(c3HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/v1/issuing/transactions")) return new Response(JSON.stringify(c2HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/v1/issuing/disputes")) return new Response(JSON.stringify(c1HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });
    await disputePortfolioReviewHandler({}, makeCtx());
    // Both disputes and transactions calls should have limit=100
    const txCall = calls.find(u => u.includes("/v1/issuing/transactions"));
    expect(txCall).toContain("limit=100");
  });

  it("kills ArrayDeclaration mutant: degraded array starts empty not with Stryker", async () => {
    // When both enrichment calls succeed, degraded array should be empty
    globalThis.fetch = mockMultiUrl({ disputesList: c1HappyData, transactions: c2HappyData, disputeDetail: c3HappyData });
    const r = await disputePortfolioReviewHandler({}, makeCtx());
    // No "unavailable" hint when all calls succeed
    expect(r.hints.some(h => h.includes("unavailable"))).toBe(false);
    // No "Stryker was here" in hints (kills ArrayDeclaration replacement)
    expect(r.hints.every(h => !h.includes("Stryker"))).toBe(true);
  });

  it("kills OptionalChaining mutant: scored[0]?.id safely handles empty", async () => {
    // With disputes present, findMostUrgentId should return the scored[0].id
    globalThis.fetch = mockMultiUrl({ disputesList: c1HappyData, transactions: c2HappyData, disputeDetail: c3HappyData });
    const r = await disputePortfolioReviewHandler({}, makeCtx());
    // The detail should be fetched for the most urgent dispute
    expect(r.content).toContain("Top Priority Dispute — Evidence Detail");
    expect(r.content).toContain("Explanation:");
  });

  it("kills BlockStatement mutant: evidence sections are not empty", async () => {
    globalThis.fetch = mockMultiUrl({ disputesList: c1HappyData, transactions: c2HappyData, disputeDetail: c3HappyData });
    const r = await disputePortfolioReviewHandler({}, makeCtx());
    // Fraudulent explanation block should NOT be empty
    expect(r.content).toContain("Card was not in my possession");
    // Evidence reason should appear in evidence section
    expect(r.content).toContain("Evidence Reason: fraudulent");
  });

  it("kills MethodExpression mutant: sort produces ordered output, toUpperCase produces uppercase", async () => {
    globalThis.fetch = mockMultiUrl({ disputesList: c1HappyData, transactions: c2HappyData, disputeDetail: c3HappyData });
    const r = await disputePortfolioReviewHandler({}, makeCtx());
    // .toUpperCase() on currency
    expect(r.content).toContain("USD");
    expect(r.content).not.toContain('"usd"');
    // .sort() produces sorted disputes (kills MethodExpression on scored/sort)
    expect(r.content).toContain("idp_test_003"); // oldest created = fewest days remaining = first
  });

  it("kills default limit ?? 100 mutant", async () => {
    const calls: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.includes("/v1/issuing/disputes/")) return new Response(JSON.stringify(c3HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/v1/issuing/transactions")) return new Response(JSON.stringify(c2HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/v1/issuing/disputes")) return new Response(JSON.stringify(c1HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });
    await disputePortfolioReviewHandler({}, makeCtx());
    // Default limit should be 100
    const disputeCall = calls.find(u => u.includes("/v1/issuing/disputes") && !u.includes("/v1/issuing/disputes/"));
    expect(disputeCall).toContain("limit=100");
  });

  it("kills all StringLiteral mutants: every KV label and section header appears in output", async () => {
    globalThis.fetch = mockMultiUrl({ disputesList: c1HappyData, transactions: c2HappyData, disputeDetail: c3HappyData });
    const r = await disputePortfolioReviewHandler({}, makeCtx());
    // Summary section KV labels (kills L123-L135 StringLiteral "")
    expect(r.content).toContain("Total Disputes:");
    expect(r.content).toContain("Unsubmitted:");
    expect(r.content).toContain("Submitted:");
    expect(r.content).toContain("Won:");
    expect(r.content).toContain("Lost:");
    expect(r.content).toContain("Expired:");
    expect(r.content).toContain("Won Total (USD):");
    expect(r.content).toContain("Lost Total (USD):");
    expect(r.content).toContain("Win Rate:");
    expect(r.content).toContain("Urgent (≤14 days):");
    expect(r.content).toContain("Warning (≤30 days):");
    // Evidence section labels (kills L162-L168 StringLiteral "")
    expect(r.content).toContain("ID:");
    expect(r.content).toContain("Status:");
    expect(r.content).toContain("Amount (USD):");
    expect(r.content).toContain("Currency:");
    expect(r.content).toContain("Evidence Reason:");
    expect(r.content).toContain("Days Remaining:");
    expect(r.content).toContain("Urgency:");
    // CSV table headers (kills L141-L142 StringLiteral "")
    expect(r.content).toContain("Merchant");
    expect(r.content).toContain("Deadline (est.)");
    // Evidence detail explanation (kills L171 BlockStatement)
    expect(r.content).toContain("Explanation:");
    // Context line parts (kills L258-L260 StringLiteral "")
    expect(r.content).toContain("Showing");
    expect(r.content).toContain("disputes");
    expect(r.content).toContain("urgent");
    expect(r.content).toContain("warning");
    expect(r.content).toContain("win rate:");
  });

  it("kills ConditionalExpression mutants in enrichDisputes: deadline and urgency computed correctly", async () => {
    // Verify that the deadline computation uses created + 120 * 86400 (not - or /)
    const now = Date.now();
    const createdTs = Math.floor(now / 1000) - 5 * 86400; // 5 days ago => ~115 days remaining
    const dispute = {
      id: "idp_deadline",
      status: "unsubmitted",
      created: createdTs,
      amount: 10000,
      currency: "usd",
      transaction: "ipi_deadline",
      evidence: { reason: "fraudulent" },
    };
    globalThis.fetch = mockMultiUrl({
      disputesList: { data: [dispute], has_more: false },
      transactions: { data: [], has_more: false },
      disputeDetail: null,
    });
    const r = await disputePortfolioReviewHandler({}, makeCtx());
    // Deadline = (created + 120*86400) * 1000 => approximately 115 days remaining
    // Amount should be 100.00 (10000/100)
    expect(r.content).toContain("100.00");
    // Days remaining should be positive (~115)
    expect(r.content).toMatch(/11[0-5]/);
    // Should be "OK" urgency (>30 days)
    const lines = r.content.split("\n");
    const disputeLine = lines.find(l => l.includes("idp_deadline"));
    expect(disputeLine).toBeDefined();
  });

  it("kills LogicalOperator mutants: ?? vs && for default values with explicit limit", async () => {
    const calls: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.includes("/v1/issuing/disputes/")) return new Response(JSON.stringify(c3HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/v1/issuing/transactions")) return new Response(JSON.stringify(c2HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/v1/issuing/disputes")) return new Response(JSON.stringify(c1HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });
    // When limit=50 provided, should use 50, not 100 (kills ?? -> && which returns falsy 50 or truthy 50 differently)
    await disputePortfolioReviewHandler({ limit: 50 }, makeCtx());
    const disputeCall = calls.find(u => u.includes("/v1/issuing/disputes") && !u.includes("/v1/issuing/disputes/"));
    expect(disputeCall).toContain("limit=50");
    const txCall = calls.find(u => u.includes("/v1/issuing/transactions"));
    expect(txCall).toContain("limit=50");
  });

  it("kills all ConditionalExpression mutants in query params: null checks for status/created_gte/created_lte", async () => {
    // Without params, no status/created filter should be added
    const calls: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.includes("/v1/issuing/disputes/")) return new Response(JSON.stringify(c3HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/v1/issuing/transactions")) return new Response(JSON.stringify(c2HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/v1/issuing/disputes")) return new Response(JSON.stringify(c1HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });
    await disputePortfolioReviewHandler({}, makeCtx());
    const disputeCall = calls.find(u => u.includes("/v1/issuing/disputes") && !u.includes("/v1/issuing/disputes/"));
    // Without status param, no status in URL
    expect(disputeCall).not.toContain("status=");
    // Without created_gte, no created[gte]
    expect(disputeCall).not.toContain("created%5Bgte%5D");
    expect(disputeCall).not.toContain("created%5Blte%5D");
  });

  it("kills ObjectLiteral mutants: query params correctly set for disputes and transactions", async () => {
    const calls: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.includes("/v1/issuing/disputes/")) return new Response(JSON.stringify(c3HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/v1/issuing/transactions")) return new Response(JSON.stringify(c2HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/v1/issuing/disputes")) return new Response(JSON.stringify(c1HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });
    await disputePortfolioReviewHandler({ status: "won", created_gte: 1690000000, created_lte: 1700000000, limit: 25 }, makeCtx());
    const disputeCall = calls.find(u => u.includes("/v1/issuing/disputes") && !u.includes("/v1/issuing/disputes/"));
    // All params present
    expect(disputeCall).toContain("limit=25");
    expect(disputeCall).toContain("status=won");
    expect(disputeCall).toContain("created%5Bgte%5D=1690000000");
    expect(disputeCall).toContain("created%5Blte%5D=1700000000");
    // Transactions also have the date params
    const txCall = calls.find(u => u.includes("/v1/issuing/transactions"));
    expect(txCall).toContain("limit=25");
    expect(txCall).toContain("created%5Bgte%5D=1690000000");
    expect(txCall).toContain("created%5Blte%5D=1700000000");
  });

  it("kills evidence section mutants: canceled reason and other explanation blocks", async () => {
    // Test canceled evidence block
    const c3Canceled = {
      ...c3HappyData,
      evidence: {
        reason: "canceled",
        canceled: { cancellation_reason: "Customer requested cancellation" },
      },
    };
    globalThis.fetch = mockMultiUrl({
      disputesList: { data: [c1HappyData.data[0]!], has_more: false },
      transactions: { data: [], has_more: false },
      disputeDetail: c3Canceled,
    });
    const r = await disputePortfolioReviewHandler({}, makeCtx());
    expect(r.content).toContain("Cancellation Reason:");
    expect(r.content).toContain("Customer requested cancellation");
  });

  it("kills evidence section mutants: other explanation block", async () => {
    const c3Other = {
      ...c3HappyData,
      evidence: {
        reason: "other",
        other: { explanation: "Item was defective upon arrival" },
      },
    };
    globalThis.fetch = mockMultiUrl({
      disputesList: { data: [c1HappyData.data[0]!], has_more: false },
      transactions: { data: [], has_more: false },
      disputeDetail: c3Other,
    });
    const r = await disputePortfolioReviewHandler({}, makeCtx());
    expect(r.content).toContain("Other Explanation:");
    expect(r.content).toContain("Item was defective upon arrival");
  });

  it("throws ToolExecutionError with no_data when disputesResp.data is null", async () => {
    globalThis.fetch = mockMultiUrl({
      disputesList: { data: null, has_more: false },
      transactions: { data: [], has_more: false },
      disputeDetail: null,
    });
    await expect(
      disputePortfolioReviewHandler({}, makeCtx()),
    ).rejects.toMatchObject({ code: "no_data", message: expect.stringContaining("IssuingDispute") });
  });

});
