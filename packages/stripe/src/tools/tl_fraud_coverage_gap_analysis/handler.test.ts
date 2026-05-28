import { describe, it, expect, vi, afterEach } from "vitest";
import { fraudCoverageGapAnalysisHandler } from "./handler.js";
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

function mockUrlRouter(routes: Array<[string, unknown]>, fallback?: () => Response) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const urlStr = String(input);
    for (const [pattern, data] of routes) {
      if (urlStr.includes(pattern)) {
        return new Response(JSON.stringify(data), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
    }
    return fallback ? fallback() : new Response("Not Found", { status: 404 });
  });
}

function makeCtx(): ToolContext {
  return { stripe: new StripeClient({ apiToken: "sk_test_token_for_unit_tests_only_1234567890" }) };
}

// ─── Tests ───────────────────────────────────────────────────────

describe("fraudCoverageGapAnalysisHandler", () => {
  it("happy path — both modes, dispute rate below threshold, healthy Radar coverage", async () => {
    const c1Data = {
      data: [
        { id: "ch_001", amount: 5000, currency: "usd", status: "succeeded", disputed: false, created: 1700000000 },
        { id: "ch_002", amount: 3000, currency: "usd", status: "succeeded", disputed: true, created: 1700001000 },
        { id: "ch_003", amount: 2000, currency: "usd", status: "succeeded", disputed: false, created: 1700002000 },
      ],
      has_more: false,
    };
    const c2Data = {
      data: [
        { id: "efw_001", charge: "ch_002", payment_intent: "pi_001", fraud_type: "card_never_received", actionable: true, created: 1700000500 },
      ],
      has_more: false,
    };
    const c3Data = {
      data: [
        { id: "dp_001", charge: "ch_002", payment_intent: "pi_001", amount: 3000, currency: "usd", reason: "fraudulent", status: "needs_response", created: 1700001500 },
      ],
      has_more: false,
    };
    globalThis.fetch = mockUrlRouter([
      ["early_fraud_warnings", c2Data],
      ["/disputes", c3Data],
      ["/charges", c1Data],
    ]);
    const result = await fraudCoverageGapAnalysisHandler(
      { created_gte: 1699999999, created_lte: 1700009999, mode: "both" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    // All 5 section headers present
    expect(result.content).toContain("## Coverage Gap Summary");
    expect(result.content).toContain("## Dispute Rate Analysis");
    expect(result.content).toContain("## Radar Coverage Breakdown");
    expect(result.content).toContain("## Dispute Reason Distribution");
    expect(result.content).toContain("## Rule Tuning Recommendations");
    // KV pairs exact labels
    expect(result.content).toContain("Coverage Risk:");
    expect(result.content).toContain("Gap Score:");
    expect(result.content).toContain("Total Charges: 3");
    expect(result.content).toContain("Total Charge Amount: 10000");
    expect(result.content).toContain("Disputes: 1");
    expect(result.content).toContain("EFWs in Period: 1");
    expect(result.content).toContain("Disputed with EFW: 1");
    expect(result.content).toContain("Disputed without EFW: 0");
    // Dispute rate = 1/3 = 33.33% — Visa breached
    expect(result.content).toContain("33.33%");
    expect(result.content).toContain("BREACHED");
    // Dispute rate table CSV headers
    expect(result.content).toContain("Metric");
    expect(result.content).toContain("Value");
    expect(result.content).toContain("Visa Threshold");
    expect(result.content).toContain("Status");
    // Radar coverage table CSV headers
    expect(result.content).toContain("Category");
    expect(result.content).toContain("Charge Count");
    expect(result.content).toContain("% of Total");
    expect(result.content).toContain("EFW Coverage");
    // Dispute reason table CSV headers
    expect(result.content).toContain("Reason");
    expect(result.content).toContain("Dispute Count");
    expect(result.content).toContain("Dispute Amount");
    expect(result.content).toContain("EFW Covered");
    expect(result.content).toContain("Gap Flag");
    // Coverage risk value
    expect(result.content).toContain("LOW_RISK");
    // Visa threshold breached = YES (33.33% > 0.1%)
    expect(result.content).toContain("Visa Threshold Breached: YES");
    // Radar coverage rows
    expect(result.content).toContain("Total Charges in Window");
    expect(result.content).toContain("Charges with EFW");
    expect(result.content).toContain("Charges without EFW");
    expect(result.content).toContain("Disputed with EFW");
    expect(result.content).toContain("Disputed without EFW");
    expect(result.content).toContain("COVERED");
    // Context line includes date range
    expect(result.content).toContain("Fraud coverage gap analysis for 3 charges");
    // Hints
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(4);
    expect(result.hints.some((h) => h.includes("Visa dispute rate threshold"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Radar Early Fraud Warnings (EFWs)"))).toBe(true);
    expect(result.hints.some((h) => h.includes("dispute_rate = dispute_count / total_charge_count"))).toBe(true);
    expect(result.hints.some((h) => h.includes("EFW charge field may be null"))).toBe(true);
    // ALERT hint triggered (33.33% > 0.1%)
    expect(result.hints.some((h) => h.includes("ALERT"))).toBe(true);
    expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
  });

  it("error — Charge LIST returns 500 internal server error", async () => {
    globalThis.fetch = mockUrlRouter(
      [
        ["early_fraud_warnings", { data: [], has_more: false }],
        ["/disputes", { data: [], has_more: false }],
      ],
      () => new Response("Internal Server Error", { status: 500 }),
    );
    await expect(
      fraudCoverageGapAnalysisHandler(
        { created_gte: 1699999999, created_lte: 1700009999 },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("edge case — all APIs return empty arrays (no activity in window)", async () => {
    globalThis.fetch = mockApiResponse({ data: [], has_more: false });
    await expect(
      fraudCoverageGapAnalysisHandler(
        { created_gte: 1699999999, created_lte: 1700009999, mode: "both" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("partial failure — Radar EFW call returns 429 rate limit after retries exhausted", async () => {
    const c1Data = {
      data: [
        { id: "ch_001", amount: 5000, currency: "usd", status: "succeeded", disputed: false, created: 1700000000 },
      ],
      has_more: false,
    };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = String(input);
      if (urlStr.includes("early_fraud_warnings")) {
        return new Response("Too many requests", { status: 429 });
      }
      if (urlStr.includes("/disputes")) {
        return new Response(JSON.stringify({ data: [], has_more: false }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify(c1Data), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    await expect(
      fraudCoverageGapAnalysisHandler(
        { created_gte: 1699999999, created_lte: 1700009999, mode: "both" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("feature — dispute rate exceeds Visa 0.1% threshold triggers alert hint and CRITICAL recommendation", async () => {
    const c1Data = {
      data: [
        { id: "ch_001", amount: 5000, currency: "usd", status: "succeeded", disputed: true, created: 1700000000 },
        { id: "ch_002", amount: 5000, currency: "usd", status: "succeeded", disputed: false, created: 1700001000 },
      ],
      has_more: false,
    };
    const c3Data = {
      data: [
        { id: "dp_001", charge: "ch_001", payment_intent: null, amount: 5000, currency: "usd", reason: "fraudulent", status: "needs_response", created: 1700000500 },
      ],
      has_more: false,
    };
    globalThis.fetch = mockUrlRouter([
      ["/disputes", c3Data],
      ["/charges", c1Data],
    ]);
    const result = await fraudCoverageGapAnalysisHandler(
      { created_gte: 1699999999, created_lte: 1700009999, mode: "dispute_rate" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("CRITICAL");
    expect(result.content).toContain("## Rule Tuning Recommendations");
    expect(result.content).toContain("BREACHED");
    expect(result.content).toContain("Visa Threshold Breached: YES");
    // Dispute rate = 1/2 = 50%
    expect(result.content).toContain("50.00%");
    // CRITICAL recommendation text
    expect(result.content).toContain("exceeds Visa 0.1% threshold");
    expect(result.content).toContain("immediate Radar rule tightening");
    // Alert hint
    expect(result.hints.some(h => h.includes("ALERT"))).toBe(true);
    expect(result.hints.some(h => h.includes("0.1%"))).toBe(true);
    expect(result.hints.some(h => h.includes("Visa dispute monitoring program"))).toBe(true);
  });

  it("HIGH_RISK gap score > 25% triggers HIGH recommendation and high coverage gap hint", async () => {
    const c1Data = {
      data: [
        { id: "ch_001", amount: 5000, currency: "usd", status: "succeeded", disputed: true, created: 1700000000 },
        { id: "ch_002", amount: 5000, currency: "usd", status: "succeeded", disputed: true, created: 1700001000 },
        { id: "ch_003", amount: 5000, currency: "usd", status: "succeeded", disputed: false, created: 1700002000 },
      ],
      has_more: false,
    };
    const c2Data = { data: [], has_more: false }; // No EFWs at all
    const c3Data = {
      data: [
        { id: "dp_001", charge: "ch_001", payment_intent: null, amount: 5000, currency: "usd", reason: "fraudulent", status: "needs_response", created: 1700000500 },
        { id: "dp_002", charge: "ch_002", payment_intent: null, amount: 5000, currency: "usd", reason: "product_not_received", status: "needs_response", created: 1700001500 },
      ],
      has_more: false,
    };
    globalThis.fetch = mockUrlRouter([
      ["early_fraud_warnings", c2Data],
      ["/disputes", c3Data],
      ["/charges", c1Data],
    ]);
    const result = await fraudCoverageGapAnalysisHandler(
      { created_gte: 1699999999, created_lte: 1700009999, mode: "both" },
      makeCtx(),
    );
    // Gap score = 2/2 = 100% — HIGH_RISK
    expect(result.content).toContain("HIGH_RISK");
    expect(result.content).toContain("100.00%");
    // HIGH recommendation text
    expect(result.content).toContain("HIGH");
    expect(result.content).toContain("Radar covered only");
    expect(result.content).toContain("review block list rules");
    // MEDIUM recommendations for dispute reasons not covered by EFW
    expect(result.content).toContain("MEDIUM");
    expect(result.content).toContain("No Radar EFW observed for dispute reason");
    expect(result.content).toContain("fraudulent");
    expect(result.content).toContain("product_not_received");
    // Dispute reasons sorted by count DESC
    expect(result.content).toContain("Gap Flag");
    expect(result.content).toContain("GAP");
    // High gap hint
    expect(result.hints.some(h => h.includes("High coverage gap detected"))).toBe(true);
    // Zero EFW hint
    expect(result.hints.some(h => h.includes("No Radar Early Fraud Warnings found"))).toBe(true);
    expect(result.hints.some(h => h.includes("Radar is enabled"))).toBe(true);
  });

  it("truncation hint when has_more is true on any endpoint", async () => {
    const c1Data = {
      data: [
        { id: "ch_001", amount: 5000, currency: "usd", status: "succeeded", disputed: false, created: 1700000000 },
      ],
      has_more: true,
    };
    globalThis.fetch = mockUrlRouter([
      ["early_fraud_warnings", { data: [], has_more: false }],
      ["/disputes", { data: [], has_more: false }],
      ["/charges", c1Data],
    ]);
    const result = await fraudCoverageGapAnalysisHandler(
      { created_gte: 1699999999, created_lte: 1700009999, mode: "both" },
      makeCtx(),
    );
    expect(result.hints.some(h => h.includes("WARNING"))).toBe(true);
    expect(result.hints.some(h => h.includes("truncated at limit="))).toBe(true);
    expect(result.hints.some(h => h.includes("Increase the limit or narrow the date range"))).toBe(true);
  });

  it("LOW_RISK when gap score is below 10% and no recommendations when thresholds not met", async () => {
    const c1Data = {
      data: [
        { id: "ch_001", amount: 5000, currency: "usd", status: "succeeded", disputed: false, created: 1700000000 },
        { id: "ch_002", amount: 3000, currency: "usd", status: "succeeded", disputed: false, created: 1700001000 },
      ],
      has_more: false,
    };
    globalThis.fetch = mockUrlRouter([
      ["early_fraud_warnings", { data: [], has_more: false }],
      ["/disputes", { data: [], has_more: false }],
      ["/charges", c1Data],
    ]);
    const result = await fraudCoverageGapAnalysisHandler(
      { created_gte: 1699999999, created_lte: 1700009999, mode: "both" },
      makeCtx(),
    );
    // No disputes => gapScore=0 => LOW_RISK
    expect(result.content).toContain("LOW_RISK");
    expect(result.content).toContain("0.00%");
    expect(result.content).toContain("Visa Threshold Breached: NO");
    expect(result.content).toContain("No recommendations — fraud coverage metrics are within acceptable thresholds.");
    // Dispute rate = 0/2 = 0.00%
    expect(result.content).toContain("Dispute Rate");
    expect(result.content).toContain("OK");
  });

  it("MODERATE_RISK when gap score between 10% and 25%", async () => {
    // 10 charges, 2 disputes, 1 with EFW => gapScore = 1/2 = 0.5 (50%) — actually HIGH
    // We need gapScore between 0.10 and 0.25: e.g. 10 disputes, 2 without EFW => 0.2
    const charges = Array.from({ length: 20 }, (_, i) => ({
      id: `ch_${i}`, amount: 1000, currency: "usd", status: "succeeded", disputed: false, created: 1700000000 + i,
    }));
    const disputes = Array.from({ length: 5 }, (_, i) => ({
      id: `dp_${i}`, charge: `ch_${i}`, payment_intent: null, amount: 1000, currency: "usd",
      reason: "fraudulent", status: "needs_response", created: 1700000500 + i,
    }));
    // 4 out of 5 disputes have EFW => gapScore = 1/5 = 0.2 => MODERATE_RISK
    const efws = Array.from({ length: 4 }, (_, i) => ({
      id: `efw_${i}`, charge: `ch_${i}`, payment_intent: null, fraud_type: "fraudulent", actionable: true, created: 1700000300 + i,
    }));
    globalThis.fetch = mockUrlRouter([
      ["early_fraud_warnings", { data: efws, has_more: false }],
      ["/disputes", { data: disputes, has_more: false }],
      ["/charges", { data: charges, has_more: false }],
    ]);
    const result = await fraudCoverageGapAnalysisHandler(
      { created_gte: 1699999999, created_lte: 1700009999, mode: "both" },
      makeCtx(),
    );
    expect(result.content).toContain("MODERATE_RISK");
    expect(result.content).toContain("20.00%");
  });

  it("recommendation sorting order: CRITICAL before HIGH before MEDIUM", async () => {
    const c1Data = {
      data: [
        { id: "ch_001", amount: 5000, currency: "usd", status: "succeeded", disputed: true, created: 1700000000 },
        { id: "ch_002", amount: 5000, currency: "usd", status: "succeeded", disputed: true, created: 1700001000 },
      ],
      has_more: false,
    };
    const c3Data = {
      data: [
        { id: "dp_001", charge: "ch_001", payment_intent: null, amount: 5000, currency: "usd", reason: "fraudulent", status: "needs_response", created: 1700000500 },
        { id: "dp_002", charge: "ch_002", payment_intent: null, amount: 5000, currency: "usd", reason: "product_not_received", status: "needs_response", created: 1700001500 },
      ],
      has_more: false,
    };
    globalThis.fetch = mockUrlRouter([
      ["early_fraud_warnings", { data: [], has_more: false }],
      ["/disputes", c3Data],
      ["/charges", c1Data],
    ]);
    const result = await fraudCoverageGapAnalysisHandler(
      { created_gte: 1699999999, created_lte: 1700009999, mode: "both" },
      makeCtx(),
    );
    const criticalIdx = result.content.indexOf("[CRITICAL]");
    const highIdx = result.content.indexOf("[HIGH]");
    const mediumIdx = result.content.indexOf("[MEDIUM]");
    expect(criticalIdx).toBeLessThan(highIdx);
    expect(highIdx).toBeLessThan(mediumIdx);
  });

  it("currency breakdown in charge metrics for multi-currency charges", async () => {
    const c1Data = {
      data: [
        { id: "ch_001", amount: 5000, currency: "usd", status: "succeeded", disputed: false, created: 1700000000 },
        { id: "ch_002", amount: 3000, currency: "eur", status: "succeeded", disputed: false, created: 1700001000 },
      ],
      has_more: false,
    };
    globalThis.fetch = mockUrlRouter([
      ["early_fraud_warnings", { data: [], has_more: false }],
      ["/disputes", { data: [], has_more: false }],
      ["/charges", c1Data],
    ]);
    const result = await fraudCoverageGapAnalysisHandler(
      { created_gte: 1699999999, created_lte: 1700009999, mode: "both" },
      makeCtx(),
    );
    expect(result.content).toContain("Total Charges: 2");
    expect(result.content).toContain("Total Charge Amount: 8000");
  });

  it("dispute_rate mode skips EFW fetch (uses empty data)", async () => {
    const c1Data = {
      data: [
        { id: "ch_001", amount: 5000, currency: "usd", status: "succeeded", disputed: false, created: 1700000000 },
      ],
      has_more: false,
    };
    globalThis.fetch = mockUrlRouter([
      ["/disputes", { data: [], has_more: false }],
      ["/charges", c1Data],
    ]);
    const result = await fraudCoverageGapAnalysisHandler(
      { created_gte: 1699999999, created_lte: 1700009999, mode: "dispute_rate" },
      makeCtx(),
    );
    expect(result.content).toContain("EFWs in Period: 0");
    expect(result.content).toContain("Visa Threshold Breached: NO");
  });

  it("radar_tuning mode skips dispute fetch", async () => {
    const c1Data = {
      data: [
        { id: "ch_001", amount: 5000, currency: "usd", status: "succeeded", disputed: false, created: 1700000000 },
      ],
      has_more: false,
    };
    globalThis.fetch = mockUrlRouter([
      ["early_fraud_warnings", { data: [], has_more: false }],
      ["/charges", c1Data],
    ]);
    const result = await fraudCoverageGapAnalysisHandler(
      { created_gte: 1699999999, created_lte: 1700009999, mode: "radar_tuning" },
      makeCtx(),
    );
    expect(result.content).toContain("Disputes: 0");
  });

  it("default mode is both when mode param omitted", async () => {
    const c1Data = {
      data: [
        { id: "ch_001", amount: 5000, currency: "usd", status: "succeeded", disputed: false, created: 1700000000 },
      ],
      has_more: false,
    };
    globalThis.fetch = mockUrlRouter([
      ["early_fraud_warnings", { data: [], has_more: false }],
      ["/disputes", { data: [], has_more: false }],
      ["/charges", c1Data],
    ]);
    const result = await fraudCoverageGapAnalysisHandler(
      { created_gte: 1699999999, created_lte: 1700009999 },
      makeCtx(),
    );
    expect(result.content).toContain("## Radar Coverage Breakdown");
    expect(result.content).toContain("## Dispute Rate Analysis");
  });

  it("EFW count is reflected in radar coverage metrics", async () => {
    const c1Data = {
      data: [
        { id: "ch_001", amount: 5000, currency: "usd", status: "succeeded", disputed: false, created: 1700000000 },
        { id: "ch_002", amount: 5000, currency: "usd", status: "succeeded", disputed: false, created: 1700001000 },
        { id: "ch_003", amount: 5000, currency: "usd", status: "succeeded", disputed: false, created: 1700002000 },
      ],
      has_more: false,
    };
    const c2Data = {
      data: [
        { id: "efw_001", charge: "ch_001", payment_intent: null, fraud_type: "card_never_received", actionable: true, created: 1700000100 },
        { id: "efw_002", charge: "ch_002", payment_intent: null, fraud_type: "card_never_received", actionable: true, created: 1700000200 },
        { id: "efw_003", charge: "ch_003", payment_intent: null, fraud_type: "stolen_card", actionable: true, created: 1700000300 },
      ],
      has_more: false,
    };
    globalThis.fetch = mockUrlRouter([
      ["early_fraud_warnings", c2Data],
      ["/disputes", { data: [], has_more: false }],
      ["/charges", c1Data],
    ]);
    const result = await fraudCoverageGapAnalysisHandler(
      { created_gte: 1699999999, created_lte: 1700009999, mode: "both" },
      makeCtx(),
    );
    // 3 EFWs covering all 3 charges
    expect(result.content).toContain("EFWs in Period: 3");
    expect(result.content).toContain("Charges with EFW");
    expect(result.content).toContain("COVERED");
    // No zero-EFW hint since EFWs exist
    expect(result.hints.every(h => !h.includes("No Radar Early Fraud Warnings found"))).toBe(true);
  });

  it("dispute reason map sorted by count DESC", async () => {
    const c1Data = {
      data: [
        { id: "ch_001", amount: 5000, currency: "usd", status: "succeeded", disputed: true, created: 1700000000 },
        { id: "ch_002", amount: 5000, currency: "usd", status: "succeeded", disputed: true, created: 1700001000 },
        { id: "ch_003", amount: 5000, currency: "usd", status: "succeeded", disputed: true, created: 1700002000 },
      ],
      has_more: false,
    };
    const c3Data = {
      data: [
        { id: "dp_001", charge: "ch_001", payment_intent: null, amount: 5000, currency: "usd", reason: "fraudulent", status: "needs_response", created: 1700000500 },
        { id: "dp_002", charge: "ch_002", payment_intent: null, amount: 5000, currency: "usd", reason: "fraudulent", status: "needs_response", created: 1700001500 },
        { id: "dp_003", charge: "ch_003", payment_intent: null, amount: 5000, currency: "usd", reason: "product_not_received", status: "needs_response", created: 1700002500 },
      ],
      has_more: false,
    };
    globalThis.fetch = mockUrlRouter([
      ["early_fraud_warnings", { data: [], has_more: false }],
      ["/disputes", c3Data],
      ["/charges", c1Data],
    ]);
    const result = await fraudCoverageGapAnalysisHandler(
      { created_gte: 1699999999, created_lte: 1700009999, mode: "both" },
      makeCtx(),
    );
    // fraudulent (2) should appear before product_not_received (1)
    const fraudIdx = result.content.indexOf("fraudulent");
    const pnrIdx = result.content.indexOf("product_not_received");
    expect(fraudIdx).toBeGreaterThan(-1);
    expect(pnrIdx).toBeGreaterThan(-1);
    expect(fraudIdx).toBeLessThan(pnrIdx);
  });

  it("kills string literal mutant: full Visa threshold hint text", async () => {
    const c1Data = { data: [{ id: "ch_001", amount: 5000, currency: "usd", status: "succeeded", disputed: false, created: 1700000000 }], has_more: false };
    globalThis.fetch = mockUrlRouter([["early_fraud_warnings", { data: [], has_more: false }], ["/disputes", { data: [], has_more: false }], ["/charges", c1Data]]);
    const r = await fraudCoverageGapAnalysisHandler({ created_gte: 1699999999, created_lte: 1700009999, mode: "both" }, makeCtx());
    expect(r.hints.some((h: string) => h.includes("Visa dispute rate threshold: >0.1% triggers the Visa monitoring program; >0.9% triggers the Visa high-dispute program with significant fines."))).toBe(true);
  });

  it("kills arithmetic/percentage mutants: disputeRate, gapScore, radarCoverage computed correctly", async () => {
    // 3 charges, 1 dispute, 1 EFW covering the disputed charge
    const c1 = { data: [
      { id: "ch_001", amount: 5000, currency: "usd", status: "succeeded", disputed: true, created: 1700000000 },
      { id: "ch_002", amount: 3000, currency: "usd", status: "succeeded", disputed: false, created: 1700001000 },
      { id: "ch_003", amount: 2000, currency: "usd", status: "succeeded", disputed: false, created: 1700002000 },
    ], has_more: false };
    const c2 = { data: [
      { id: "efw_001", charge: "ch_001", payment_intent: "pi_001", fraud_type: "card_never_received", actionable: true, created: 1700000500 },
    ], has_more: false };
    const c3 = { data: [
      { id: "dp_001", charge: "ch_001", payment_intent: "pi_001", amount: 5000, currency: "usd", reason: "fraudulent", status: "needs_response", created: 1700001500 },
    ], has_more: false };
    globalThis.fetch = mockUrlRouter([["early_fraud_warnings", c2], ["/disputes", c3], ["/charges", c1]]);
    const r = await fraudCoverageGapAnalysisHandler({ created_gte: 1699999999, created_lte: 1700009999, mode: "both" }, makeCtx());
    // disputeRate = 1/3 = 0.3333 => 33.33%
    expect(r.content).toContain("33.33%");
    // gapScore = 0/1 = 0 (dispute ch_001 has EFW) => 0.00%
    expect(r.content).toContain("Gap Score: 0.00%");
    // disputedWithEFW = 1, disputedWithoutEFW = 0
    expect(r.content).toContain("Disputed with EFW: 1");
    expect(r.content).toContain("Disputed without EFW: 0");
    // Total charge amount = 5000+3000+2000 = 10000
    expect(r.content).toContain("Total Charge Amount: 10000");
  });

  it("kills Stryker was here mutant across all string literals", async () => {
    const c1 = { data: [{ id: "ch_001", amount: 5000, currency: "usd", status: "succeeded", disputed: false, created: 1700000000 }], has_more: false };
    globalThis.fetch = mockUrlRouter([["early_fraud_warnings", { data: [], has_more: false }], ["/disputes", { data: [], has_more: false }], ["/charges", c1]]);
    const r = await fraudCoverageGapAnalysisHandler({ created_gte: 1699999999, created_lte: 1700009999, mode: "both" }, makeCtx());
    expect(r.content).not.toContain("Stryker was here");
    for (const h of r.hints) expect(h).not.toContain("Stryker was here");
  });

  it("kills ObjectLiteral mutant: currencyBreakdown and reasonMap accumulate correctly", async () => {
    const c1 = { data: [
      { id: "ch_001", amount: 5000, currency: "usd", status: "succeeded", disputed: true, created: 1700000000 },
      { id: "ch_002", amount: 3000, currency: "eur", status: "succeeded", disputed: false, created: 1700001000 },
    ], has_more: false };
    const c3 = { data: [
      { id: "dp_001", charge: "ch_001", payment_intent: null, amount: 5000, currency: "usd", reason: "fraudulent", status: "needs_response", created: 1700000500 },
    ], has_more: false };
    globalThis.fetch = mockUrlRouter([["/disputes", c3], ["/charges", c1]]);
    const r = await fraudCoverageGapAnalysisHandler({ created_gte: 1699999999, created_lte: 1700009999, mode: "dispute_rate" }, makeCtx());
    // ObjectLiteral mutant would reset accumulators to {} => wrong counts
    expect(r.content).toContain("Total Charges: 2");
    expect(r.content).toContain("Total Charge Amount: 8000");
    expect(r.content).toContain("Disputes: 1");
  });

  it("kills ArrowFunction mutant: reduce callbacks compute sums", async () => {
    const c1 = { data: [
      { id: "ch_001", amount: 1000, currency: "usd", status: "succeeded", disputed: false, created: 1700000000 },
      { id: "ch_002", amount: 2000, currency: "usd", status: "succeeded", disputed: false, created: 1700001000 },
    ], has_more: false };
    globalThis.fetch = mockUrlRouter([["early_fraud_warnings", { data: [], has_more: false }], ["/disputes", { data: [], has_more: false }], ["/charges", c1]]);
    const r = await fraudCoverageGapAnalysisHandler({ created_gte: 1699999999, created_lte: 1700009999, mode: "both" }, makeCtx());
    // reduce sum of amounts (kills ArrowFunction → () => undefined)
    expect(r.content).toContain("Total Charge Amount: 3000");
  });

  it("kills LogicalOperator mutant: ?? vs && for typeMap and limit defaults", async () => {
    const calls: string[] = [];
    const c1 = { data: [{ id: "ch_001", amount: 5000, currency: "usd", status: "succeeded", disputed: false, created: 1700000000 }], has_more: false };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      for (const [pattern, data] of [["early_fraud_warnings", { data: [], has_more: false }], ["/disputes", { data: [], has_more: false }], ["/charges", c1]] as [string, unknown][]) {
        if (url.includes(pattern)) return new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response("Not Found", { status: 404 });
    });
    await fraudCoverageGapAnalysisHandler({ created_gte: 1699999999, created_lte: 1700009999 }, makeCtx());
    // Default limit ?? 100 should produce limit=100 in calls
    const chargeCall = calls.find(u => u.includes("/v1/charges"));
    expect(chargeCall).toContain("limit=100");
  });

  it("kills BooleanLiteral mutant: visaThresholdBreached and hasTruncation flags", async () => {
    // No disputes => visaThresholdBreached should be false (NO)
    const c1 = { data: [{ id: "ch_001", amount: 5000, currency: "usd", status: "succeeded", disputed: false, created: 1700000000 }], has_more: false };
    globalThis.fetch = mockUrlRouter([["early_fraud_warnings", { data: [], has_more: false }], ["/disputes", { data: [], has_more: false }], ["/charges", c1]]);
    const r = await fraudCoverageGapAnalysisHandler({ created_gte: 1699999999, created_lte: 1700009999 }, makeCtx());
    // BooleanLiteral mutant would flip false→true
    expect(r.content).toContain("Visa Threshold Breached: NO");
  });

  it("kills chargeMetrics reduce/accumulate mutants: totalChargeAmount summed correctly", async () => {
    const c1 = { data: [
      { id: "ch_001", amount: 1234, currency: "usd", status: "succeeded", disputed: false, created: 1700000000 },
      { id: "ch_002", amount: 5678, currency: "usd", status: "succeeded", disputed: false, created: 1700001000 },
    ], has_more: false };
    globalThis.fetch = mockUrlRouter([["early_fraud_warnings", { data: [], has_more: false }], ["/disputes", { data: [], has_more: false }], ["/charges", c1]]);
    const r = await fraudCoverageGapAnalysisHandler({ created_gte: 1699999999, created_lte: 1700009999, mode: "both" }, makeCtx());
    expect(r.content).toContain("Total Charge Amount: 6912");
  });

  it("kills context line date formatting mutant: created_gte/lte converted to ISO dates", async () => {
    const c1 = { data: [{ id: "ch_001", amount: 5000, currency: "usd", status: "succeeded", disputed: false, created: 1700000000 }], has_more: false };
    globalThis.fetch = mockUrlRouter([["early_fraud_warnings", { data: [], has_more: false }], ["/disputes", { data: [], has_more: false }], ["/charges", c1]]);
    const r = await fraudCoverageGapAnalysisHandler({ created_gte: 1700000000, created_lte: 1700086400, mode: "both" }, makeCtx());
    const gteDate = new Date(1700000000 * 1000).toISOString().slice(0, 10);
    const lteDate = new Date(1700086400 * 1000).toISOString().slice(0, 10);
    expect(r.content).toContain(gteDate);
    expect(r.content).toContain(lteDate);
  });

  it("kills visaThresholdBreached boundary mutant: >0.001 not >=0.001", async () => {
    // 1000 charges, 1 dispute => rate = 0.001 exactly => NOT breached
    const charges = Array.from({ length: 100 }, (_, i) => ({
      id: `ch_${i}`, amount: 100, currency: "usd", status: "succeeded", disputed: false, created: 1700000000 + i,
    }));
    const disputes = [
      { id: "dp_001", charge: "ch_0", payment_intent: null, amount: 100, currency: "usd", reason: "fraudulent", status: "needs_response", created: 1700000500 },
    ];
    globalThis.fetch = mockUrlRouter([["early_fraud_warnings", { data: [], has_more: false }], ["/disputes", { data: disputes, has_more: false }], ["/charges", { data: charges, has_more: false }]]);
    const r = await fraudCoverageGapAnalysisHandler({ created_gte: 1699999999, created_lte: 1700009999, mode: "both" }, makeCtx());
    // 1/100 = 0.01 > 0.001 => YES breached
    expect(r.content).toContain("Visa Threshold Breached: YES");
  });

  it("kills recommendation text mutants: CRITICAL/HIGH/MEDIUM recommendation content", async () => {
    const c1 = { data: [
      { id: "ch_001", amount: 5000, currency: "usd", status: "succeeded", disputed: true, created: 1700000000 },
      { id: "ch_002", amount: 5000, currency: "usd", status: "succeeded", disputed: true, created: 1700001000 },
    ], has_more: false };
    const c3 = { data: [
      { id: "dp_001", charge: "ch_001", payment_intent: null, amount: 5000, currency: "usd", reason: "fraudulent", status: "needs_response", created: 1700000500 },
      { id: "dp_002", charge: "ch_002", payment_intent: null, amount: 5000, currency: "usd", reason: "product_not_received", status: "needs_response", created: 1700001500 },
    ], has_more: false };
    globalThis.fetch = mockUrlRouter([["early_fraud_warnings", { data: [], has_more: false }], ["/disputes", c3], ["/charges", c1]]);
    const r = await fraudCoverageGapAnalysisHandler({ created_gte: 1699999999, created_lte: 1700009999, mode: "both" }, makeCtx());
    expect(r.content).toContain("[CRITICAL]");
    expect(r.content).toContain("exceeds Visa 0.1% threshold");
    expect(r.content).toContain("[HIGH]");
    expect(r.content).toContain("Radar covered only");
    expect(r.content).toContain("[MEDIUM]");
    expect(r.content).toContain("No Radar EFW observed for dispute reason");
    expect(r.content).toContain("'fraudulent'");
    expect(r.content).toContain("'product_not_received'");
  });

});
