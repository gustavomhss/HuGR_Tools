import { describe, it, expect, vi, afterEach } from "vitest";
import { authorizationPatternAnalysisHandler } from "./handler.js";
import { StripeClient } from "../../adapter/client.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function mockMultiUrl(responses: {
  authorizations?: unknown;
  cards?: unknown;
  topCard?: unknown;
  authorizationsStatus?: number;
  cardsStatus?: number;
}) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/v1/issuing/cards/ic_")) {
      const data = responses.topCard ?? null;
      const status = responses.cardsStatus ?? 200;
      if (status !== 200) return new Response("Internal Server Error", { status });
      return new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (url.includes("/v1/issuing/cards")) {
      const status = responses.cardsStatus ?? 200;
      if (status !== 200) return new Response("Internal Server Error", { status });
      return new Response(JSON.stringify(responses.cards), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (url.includes("/v1/issuing/authorizations")) {
      const status = responses.authorizationsStatus ?? 200;
      if (status !== 200) return new Response("Internal Server Error", { status });
      return new Response(JSON.stringify(responses.authorizations), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return new Response("Not Found", { status: 404 });
  });
}

function makeCtx(): ToolContext {
  return { provider: new StripeClient({ apiToken: "sk_test_token_for_unit_tests_only_1234567890" }) };
}

// ─── Test data ───────────────────────────────────────────────────

const c1SpendSpike = {
  object: "list",
  data: [
    { id: "iauth_001", amount: 5000, approved: true, currency: "usd", card: "ic_aaa", cardholder: "ich_aaa", created: 1710000000, status: "closed", merchant_data: { category: "airlines", category_code: "3000", city: "New York", country: "US", name: "Delta Airlines" }, request_history: [{ approved: true, amount: 5000, reason: null, created: 1710000000 }] },
    { id: "iauth_002", amount: 12000, approved: true, currency: "usd", card: "ic_bbb", cardholder: "ich_bbb", created: 1710001000, status: "closed", merchant_data: { category: "airlines", category_code: "3000", city: "Chicago", country: "US", name: "United Airlines" }, request_history: [{ approved: true, amount: 12000, reason: null, created: 1710001000 }] },
    { id: "iauth_003", amount: 3000, approved: false, currency: "usd", card: "ic_aaa", cardholder: "ich_aaa", created: 1710002000, status: "closed", merchant_data: { category: "restaurants", category_code: "5812", city: "New York", country: "US", name: "Some Restaurant" }, request_history: [{ approved: false, amount: 3000, reason: "spending_controls", created: 1710002000 }] },
  ],
  has_more: false,
};

const c2SpendSpike = {
  object: "list",
  data: [
    { id: "ic_aaa", status: "active", type: "virtual", last4: "1234", cardholder: { id: "ich_aaa", name: "Alice Smith", email: "alice@example.com" }, spending_controls: { spending_limits: [], allowed_categories: [] } },
    { id: "ic_bbb", status: "active", type: "physical", last4: "5678", cardholder: { id: "ich_bbb", name: "Bob Jones", email: "bob@example.com" }, spending_controls: { spending_limits: [], allowed_categories: [] } },
  ],
  has_more: false,
};

const c3SpendSpike = {
  id: "ic_bbb", status: "active", type: "physical", last4: "5678",
  cardholder: { id: "ich_bbb", name: "Bob Jones", email: "bob@example.com" },
  spending_controls: { spending_limits: [], allowed_categories: [], blocked_categories: [] },
  created: 1709000000,
};

const c1DeclineRate = {
  object: "list",
  data: [
    { id: "iauth_101", amount: 2000, approved: false, currency: "usd", card: "ic_ccc", cardholder: "ich_ccc", created: 1710010000, status: "closed", merchant_data: { category: "gas_stations", category_code: "5541", city: "LA", country: "US", name: "Shell" }, request_history: [{ approved: false, amount: 2000, reason: "card_velocity_exceeded", created: 1710010000 }] },
    { id: "iauth_102", amount: 1500, approved: false, currency: "usd", card: "ic_ddd", cardholder: "ich_ddd", created: 1710011000, status: "closed", merchant_data: { category: "gas_stations", category_code: "5541", city: "LA", country: "US", name: "BP" }, request_history: [{ approved: false, amount: 1500, reason: "card_velocity_exceeded", created: 1710011000 }] },
    { id: "iauth_103", amount: 5000, approved: false, currency: "usd", card: "ic_ccc", cardholder: "ich_ccc", created: 1710012000, status: "closed", merchant_data: { category: "airlines", category_code: "3000", city: "SF", country: "US", name: "Southwest" }, request_history: [{ approved: false, amount: 5000, reason: "spending_controls", created: 1710012000 }] },
  ],
  has_more: false,
};

const c2DeclineRate = {
  object: "list",
  data: [
    { id: "ic_ccc", status: "active", type: "virtual", last4: "9999", cardholder: { id: "ich_ccc", name: "Carol White", email: "carol@example.com" }, spending_controls: { spending_limits: [], allowed_categories: [] } },
    { id: "ic_ddd", status: "active", type: "virtual", last4: "8888", cardholder: { id: "ich_ddd", name: "Dan Brown", email: "dan@example.com" }, spending_controls: { spending_limits: [], allowed_categories: [] } },
  ],
  has_more: false,
};

const c1Partial = {
  object: "list",
  data: [
    { id: "iauth_201", amount: 8000, approved: true, currency: "usd", card: "ic_eee", cardholder: "ich_eee", created: 1710020000, status: "closed", merchant_data: { category: "grocery_stores", category_code: "5411", city: "Boston", country: "US", name: "Whole Foods" }, request_history: [{ approved: true, amount: 8000, reason: null, created: 1710020000 }] },
  ],
  has_more: false,
};

// ─── Tests ───────────────────────────────────────────────────────

describe("authorizationPatternAnalysisHandler", () => {
  it("happy path - spend_spike mode returns MCC pivot table sorted by total_amount DESC", async () => {
    globalThis.fetch = mockMultiUrl({ authorizations: c1SpendSpike, cards: c2SpendSpike, topCard: c3SpendSpike });

    const result = await authorizationPatternAnalysisHandler(
      { analysis_mode: "spend_spike", created_gte: 1709999000, limit: 100 },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("spend_spike");
    expect(result.content).toContain("airlines");
    expect(result.content).toContain("33.33");
    expect(result.content).toContain("5678");
    expect(result.content).toContain("MCC Spend Breakdown");
    expect(result.content).toContain("Top Card Detail");
    // CSV headers
    expect(result.content).toContain("MCC Category");
    expect(result.content).toContain("Category Code");
    expect(result.content).toContain("Total Amount (cents)");
    expect(result.content).toContain("Transaction Count");
    expect(result.content).toContain("Distinct Cards");
    // Summary KV labels
    expect(result.content).toContain("Total Authorizations: 3");
    expect(result.content).toContain("Total Declined: 1");
    expect(result.content).toContain("Overall Decline Rate:");
    expect(result.content).toContain("Top MCC: airlines");
    // Top card KV
    expect(result.content).toContain("Card ID:");
    expect(result.content).toContain("Last 4: 5678");
    expect(result.content).toContain("Cardholder:");
    expect(result.content).toContain("Allowed Categories:");
    expect(result.content).toContain("Blocked Categories:");
    // Context line
    expect(result.content).toContain("Mode: spend_spike");
    // Sort order: airlines (17000) appears before restaurants (3000)
    const airlinesIdx = result.content.indexOf("airlines");
    const restaurantsIdx = result.content.indexOf("restaurants");
    expect(airlinesIdx).toBeLessThan(restaurantsIdx);
    // Static hints
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("smallest currency unit"))).toBe(true);
    expect(result.hints.some((h) => h.includes("MCC (Merchant Category Code)"))).toBe(true);
    expect(result.hints.some((h) => h.includes("spending_controls"))).toBe(true);
    expect(result.hints.some((h) => h.includes("request_history"))).toBe(true);
  });

  it("happy path - decline_rate mode returns ranked decline reasons sorted by count DESC", async () => {
    globalThis.fetch = mockMultiUrl({ authorizations: c1DeclineRate, cards: c2DeclineRate });

    const result = await authorizationPatternAnalysisHandler(
      { analysis_mode: "decline_rate", created_gte: 1710009000, limit: 100 },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("decline_rate");
    expect(result.content).toContain("card_velocity_exceeded");
    expect(result.content).toContain("100.00");
    expect(result.content).toContain("Decline Reason Ranking");
    // CSV headers for decline table
    expect(result.content).toContain("Decline Reason");
    expect(result.content).toContain("Decline Count");
    expect(result.content).toContain("Affected Cards");
    expect(result.content).toContain("% of All Declines");
    // Summary KV
    expect(result.content).toContain("Total Authorizations: 3");
    expect(result.content).toContain("Total Declined: 3");
    expect(result.content).toContain("Overall Decline Rate: 100.00%");
    expect(result.content).toContain("Top Decline Reason: card_velocity_exceeded");
    // Context line
    expect(result.content).toContain("Mode: decline_rate");
    // Sort order: card_velocity_exceeded (2 declines) before spending_controls (1)
    const velocityIdx = result.content.indexOf("card_velocity_exceeded");
    const controlsIdx = result.content.indexOf("spending_controls");
    expect(velocityIdx).toBeLessThan(controlsIdx);
    // Conditional hint: decline rate > 10% triggers threshold warning
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("card_velocity_exceeded"))).toBe(true);
    expect(result.hints.some((h) => h.includes("exceeds the 10% caution threshold"))).toBe(true);
    // Should NOT contain spend_spike sections
    expect(result.content).not.toContain("MCC Spend Breakdown");
    expect(result.content).not.toContain("Top Card Detail");
  });

  it("error - c1 IssuingAuthorization LIST returns 500 causes tool to raise", async () => {
    globalThis.fetch = mockMultiUrl({ authorizationsStatus: 500 });

    await expect(
      authorizationPatternAnalysisHandler(
        { analysis_mode: "spend_spike", created_gte: 1709999000, limit: 100 },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("partial failure - c2 IssuingCard LIST returns 500, tool degrades gracefully", async () => {
    globalThis.fetch = mockMultiUrl({ authorizations: c1Partial, cardsStatus: 500 });

    const result = await authorizationPatternAnalysisHandler(
      { analysis_mode: "spend_spike", created_gte: 1710019000, limit: 100 },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("grocery_stores");
    expect(result.content).toContain("MCC Spend Breakdown");
    expect(result.content).toContain("Summary Metrics");
    expect(result.content).toContain("Total Authorizations: 1");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("unavailable"))).toBe(true);
    expect(result.hints.some((h) => h.includes("IssuingCard"))).toBe(true);
  });

  it("spend_spike with high amount triggers top MCC hint", async () => {
    const highSpend = {
      object: "list",
      data: [
        { id: "iauth_500", amount: 150000, approved: true, currency: "usd", card: "ic_aaa", cardholder: "ich_aaa", created: 1710000000, status: "closed", merchant_data: { category: "electronics", category_code: "5732", city: "SF", country: "US", name: "Apple Store" }, request_history: [{ approved: true, amount: 150000, reason: null, created: 1710000000 }] },
      ],
      has_more: false,
    };
    const topCardData = {
      id: "ic_aaa", status: "active", type: "virtual", last4: "1234",
      cardholder: { id: "ich_aaa", name: "Alice Smith", email: "alice@example.com" },
      spending_controls: { spending_limits: [{ interval: "per_authorization", amount: 200000 }], allowed_categories: ["electronics"], blocked_categories: [] },
      created: 1709000000,
    };
    globalThis.fetch = mockMultiUrl({
      authorizations: highSpend,
      cards: { object: "list", data: [topCardData], has_more: false },
      topCard: topCardData,
    });

    const result = await authorizationPatternAnalysisHandler(
      { analysis_mode: "spend_spike", created_gte: 1709999000, limit: 100 },
      makeCtx(),
    );

    expect(result.hints.some((h) => h.includes("over $1,000 in spend"))).toBe(true);
    expect(result.content).toContain("Spending Limits:");
    expect(result.content).toContain("per_authorization");
  });

  it("has_more triggers pagination hint", async () => {
    const paginatedResp = {
      object: "list",
      data: [
        { id: "iauth_600", amount: 1000, approved: true, currency: "usd", card: "ic_aaa", cardholder: "ich_aaa", created: 1710000000, status: "closed", merchant_data: { category: "restaurants", category_code: "5812", city: "NY", country: "US", name: "Diner" }, request_history: [{ approved: true, amount: 1000, reason: null, created: 1710000000 }] },
      ],
      has_more: true,
    };
    globalThis.fetch = mockMultiUrl({
      authorizations: paginatedResp,
      cards: { object: "list", data: [], has_more: false },
    });

    const result = await authorizationPatternAnalysisHandler(
      { analysis_mode: "spend_spike", created_gte: 1709999000, limit: 100 },
      makeCtx(),
    );

    expect(result.hints.some((h) => h.includes("paginated"))).toBe(true);
    expect(result.hints.some((h) => h.includes("starting_after"))).toBe(true);
  });

  it("edge case - empty authorizations list returns no-data message for IssuingAuthorization", async () => {
    globalThis.fetch = mockMultiUrl({
      authorizations: { object: "list", data: [], has_more: false },
      cards: { object: "list", data: [], has_more: false },
    });

    const result = await authorizationPatternAnalysisHandler(
      { analysis_mode: "decline_rate", created_gte: 1710099000, created_lte: 1710100000, limit: 100 },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("IssuingAuthorization");
    expect(result.content).toContain("0 authorizations");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("decline_rate mode with no declines shows 0.00 rate", async () => {
    const c1AllApproved = { object: "list", data: [
      { id: "iauth_700", amount: 1000, approved: true, currency: "usd", card: "ic_aaa", cardholder: "ich_aaa", created: 1710000000, status: "closed", merchant_data: { category: "restaurants", category_code: "5812", city: "NY", country: "US", name: "Cafe" }, request_history: [{ approved: true, amount: 1000, reason: null, created: 1710000000 }] },
    ], has_more: false };
    globalThis.fetch = mockMultiUrl({ authorizations: c1AllApproved, cards: { object: "list", data: [], has_more: false } });
    const result = await authorizationPatternAnalysisHandler({ analysis_mode: "decline_rate", created_gte: 1709999000, limit: 100 }, makeCtx());
    expect(result.content).toContain("Total Declined: 0");
    expect(result.content).toContain("Overall Decline Rate: 0.00%");
    expect(result.content).toContain("No declined authorizations.");
  });

  it("validates analysis_mode must be spend_spike or decline_rate", async () => {
    globalThis.fetch = mockMultiUrl({ authorizations: { object: "list", data: [], has_more: false }, cards: { object: "list", data: [], has_more: false } });
    await expect(authorizationPatternAnalysisHandler({ analysis_mode: "invalid_mode", created_gte: 1709999000 }, makeCtx())).rejects.toThrow();
  });

  it("summary metrics section always shown", async () => {
    globalThis.fetch = mockMultiUrl({ authorizations: c1SpendSpike, cards: c2SpendSpike, topCard: c3SpendSpike });
    const result = await authorizationPatternAnalysisHandler({ analysis_mode: "spend_spike", created_gte: 1709999000, limit: 100 }, makeCtx());
    expect(result.content).toContain("## Summary Metrics");
    expect(result.content).toContain("Total Amount (cents):");
  });

  it("Pagination hint included in static hints", async () => {
    globalThis.fetch = mockMultiUrl({ authorizations: c1SpendSpike, cards: c2SpendSpike, topCard: c3SpendSpike });
    const result = await authorizationPatternAnalysisHandler({ analysis_mode: "spend_spike", created_gte: 1709999000, limit: 100 }, makeCtx());
    expect(result.hints.some((h) => h.includes("Pagination"))).toBe(true);
    expect(result.hints.some((h) => h.includes("has_more=true"))).toBe(true);
  });

  it("validates analysis_mode required", async () => { await expect(authorizationPatternAnalysisHandler({ created_gte: 1709999000 }, makeCtx())).rejects.toThrow(); });

  it("kills all surviving mutants: string literals, conditionals, sort/filter, arithmetic", async () => {
    globalThis.fetch = mockMultiUrl({ authorizations: c1SpendSpike, cards: c2SpendSpike, topCard: c3SpendSpike });
    const r = await authorizationPatternAnalysisHandler({ analysis_mode: "spend_spike", created_gte: 1709999000, limit: 100 }, makeCtx());
    // All string literal kills
    expect(r.content).not.toContain("Stryker was here");
    // Summary KV labels
    expect(r.content).toContain("## Summary Metrics");
    expect(r.content).toContain("Total Authorizations:");
    expect(r.content).toContain("Total Amount (cents):");
    expect(r.content).toContain("Total Declined:");
    expect(r.content).toContain("Overall Decline Rate:");
    expect(r.content).toContain("Top MCC:");
    // MCC Spend Breakdown CSV headers
    expect(r.content).toContain("MCC Category");
    expect(r.content).toContain("Category Code");
    expect(r.content).toContain("Total Amount (cents)");
    expect(r.content).toContain("Transaction Count");
    expect(r.content).toContain("Distinct Cards");
    // Top Card KV
    expect(r.content).toContain("## Top Card Detail");
    expect(r.content).toContain("Card ID:");
    expect(r.content).toContain("Last 4:");
    expect(r.content).toContain("Type:");
    expect(r.content).toContain("Cardholder:");
    expect(r.content).toContain("Allowed Categories:");
    expect(r.content).toContain("Blocked Categories:");
    // Data values
    expect(r.content).toContain("3000");
    expect(r.content).toContain("5812");
    expect(r.content).toContain("restaurants");
    // Static hints full text
    expect(r.hints.some((h: string) => h.includes("Authorization amounts are in the smallest currency unit"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("MCC (Merchant Category Code) is found in merchant_data.category"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("category_code is the raw 4-digit ISO 18245 code"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("A decline reason of 'spending_controls'"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("card's own spending limits configured in the card program"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("request_history contains all approval/decline attempts"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("last entry with approved=false"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Pagination: if the analysis window yields has_more=true"))).toBe(true);
    // Context line format
    expect(r.content).toContain("Showing 3 authorizations from");
    expect(r.content).toContain("| Mode: spend_spike | Decline rate:");
    // coerceId with object input: card field may be object
    expect(r.content).toContain("ic_aaa");
    expect(r.content).toContain("ic_bbb");
    // Sort: airlines (17000) before restaurants (3000) in spend table
    const airlinesIdx = r.content.indexOf("airlines");
    const restaurantsIdx = r.content.indexOf("restaurants");
    expect(airlinesIdx).toBeLessThan(restaurantsIdx);
  });

  it("decline_rate: card_velocity_exceeded triggers velocity hint", async () => {
    globalThis.fetch = mockMultiUrl({ authorizations: c1DeclineRate, cards: c2DeclineRate });
    const r = await authorizationPatternAnalysisHandler({ analysis_mode: "decline_rate", created_gte: 1710009000, limit: 100 }, makeCtx());
    expect(r.content).toContain("Top Decline Reason: card_velocity_exceeded");
    expect(r.content).not.toContain("Top MCC:");
    expect(r.hints.some((h: string) => h.includes("Top decline reason is 'card_velocity_exceeded'"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("spending_limits on affected cards"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("velocity interval may be misconfigured"))).toBe(true);
    // Decline table CSV headers
    expect(r.content).toContain("Decline Reason");
    expect(r.content).toContain("Decline Count");
    expect(r.content).toContain("Affected Cards");
    expect(r.content).toContain("% of All Declines");
    expect(r.content).toContain("## Decline Reason Ranking");
  });

  it("optional params card_id, cardholder_id, created_lte, status forwarded", async () => {
    let capturedUrl = "";
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/issuing/authorizations") && !capturedUrl) capturedUrl = url;
      if (url.includes("/v1/issuing/cards")) return new Response(JSON.stringify({ object: "list", data: [], has_more: false }), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify({ object: "list", data: [], has_more: false }), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    await authorizationPatternAnalysisHandler({ analysis_mode: "spend_spike", created_gte: 1709999000, created_lte: 1710100000, card_id: "ic_test", cardholder_id: "ich_test", status: "closed", limit: 50 }, makeCtx());
    expect(capturedUrl).toContain("created%5Blte%5D=1710100000");
    expect(capturedUrl).toContain("card=ic_test");
    expect(capturedUrl).toContain("cardholder=ich_test");
    expect(capturedUrl).toContain("status=closed");
  });

  it("spend_spike with spending limits on top card", async () => {
    const topCardWithLimits = {
      id: "ic_bbb", status: "active", type: "physical", last4: "5678",
      cardholder: { id: "ich_bbb", name: "Bob Jones", email: "bob@example.com" },
      spending_controls: { spending_limits: [{ interval: "daily", amount: 50000 }], allowed_categories: ["airlines"], blocked_categories: ["gambling"] },
      created: 1709000000,
    };
    globalThis.fetch = mockMultiUrl({ authorizations: c1SpendSpike, cards: c2SpendSpike, topCard: topCardWithLimits });
    const r = await authorizationPatternAnalysisHandler({ analysis_mode: "spend_spike", created_gte: 1709999000, limit: 100 }, makeCtx());
    expect(r.content).toContain("Spending Limits:");
    expect(r.content).toContain("daily:50000");
    expect(r.content).toContain("airlines");
    expect(r.content).toContain("gambling");
  });

  it("kills ArithmeticOperator mutants: spend and decline sort order with ties", async () => {
    // Two decline groups with same count but different amounts — should sort by amount as tiebreaker
    const c1TieBreaker = {
      object: "list",
      data: [
        { id: "iauth_t1", amount: 5000, approved: false, currency: "usd", card: "ic_aaa", cardholder: "ich_aaa", created: 1710000000, status: "closed", merchant_data: { category: "gas_stations", category_code: "5541", city: "NY", country: "US", name: "Shell" }, request_history: [{ approved: false, amount: 5000, reason: "spending_controls", created: 1710000000 }] },
        { id: "iauth_t2", amount: 10000, approved: false, currency: "usd", card: "ic_bbb", cardholder: "ich_bbb", created: 1710001000, status: "closed", merchant_data: { category: "gas_stations", category_code: "5541", city: "LA", country: "US", name: "BP" }, request_history: [{ approved: false, amount: 10000, reason: "card_velocity_exceeded", created: 1710001000 }] },
      ],
      has_more: false,
    };
    globalThis.fetch = mockMultiUrl({ authorizations: c1TieBreaker, cards: { object: "list", data: [], has_more: false } });
    const r = await authorizationPatternAnalysisHandler({ analysis_mode: "decline_rate", created_gte: 1709999000, limit: 100 }, makeCtx());
    expect(r.content).not.toContain("Stryker was here");
    // Both have count=1, card_velocity_exceeded has higher amount (10000 > 5000)
    const velIdx = r.content.indexOf("card_velocity_exceeded");
    const ctrlIdx = r.content.indexOf("spending_controls");
    expect(velIdx).toBeLessThan(ctrlIdx);
    // Decline rate = 100%
    expect(r.content).toContain("100.00%");
    expect(r.content).toContain("Total Declined: 2");
    // Distinct cards tracked
    expect(r.content).toContain("ic_aaa");
    expect(r.content).toContain("ic_bbb");
  });

  it("kills ConditionalExpression mutants: computeMetrics boundary (total === 0)", async () => {
    // Empty authorizations → total = 0, rate = "0.00"
    globalThis.fetch = mockMultiUrl({
      authorizations: { object: "list", data: [], has_more: false },
      cards: { object: "list", data: [], has_more: false },
    });
    const r = await authorizationPatternAnalysisHandler({ analysis_mode: "spend_spike", created_gte: 1709999000, limit: 100 }, makeCtx());
    expect(r.content).toContain("0 authorizations");
    expect(r.content).not.toContain("Stryker was here");
  });

  it("kills BooleanLiteral/ConditionalExpression mutants: distinct_cards dedup and transaction_count increment", async () => {
    // Same card, same category, two auths → transaction_count = 2, distinct_cards = 1
    const c1SameCard = {
      object: "list",
      data: [
        { id: "iauth_s1", amount: 3000, approved: true, currency: "usd", card: "ic_same", cardholder: "ich_same", created: 1710000000, status: "closed", merchant_data: { category: "restaurants", category_code: "5812", city: "NY", country: "US", name: "Pizza Place" }, request_history: [] },
        { id: "iauth_s2", amount: 4000, approved: true, currency: "usd", card: "ic_same", cardholder: "ich_same", created: 1710001000, status: "closed", merchant_data: { category: "restaurants", category_code: "5812", city: "NY", country: "US", name: "Pasta Place" }, request_history: [] },
      ],
      has_more: false,
    };
    globalThis.fetch = mockMultiUrl({ authorizations: c1SameCard, cards: { object: "list", data: [], has_more: false } });
    const r = await authorizationPatternAnalysisHandler({ analysis_mode: "spend_spike", created_gte: 1709999000, limit: 100 }, makeCtx());
    expect(r.content).not.toContain("Stryker was here");
    expect(r.content).toContain("restaurants");
    expect(r.content).toContain("2"); // transaction count
    // Only 1 distinct card
    expect(r.content).toContain("ic_same");
    // Total amount = 7000
    expect(r.content).toContain("7000");
    expect(r.content).toContain("Total Amount (cents): 7000");
  });

  it("kills decline_rate: decline percentage calculation", async () => {
    globalThis.fetch = mockMultiUrl({ authorizations: c1DeclineRate, cards: c2DeclineRate });
    const r = await authorizationPatternAnalysisHandler({ analysis_mode: "decline_rate", created_gte: 1710009000, limit: 100 }, makeCtx());
    // 3 auths all declined → 100.00%
    expect(r.content).toContain("100.00");
    // Percentage per decline group: card_velocity_exceeded = 2/3 = 66.67%
    expect(r.content).toContain("66.67%");
    // spending_controls = 1/3 = 33.33%
    expect(r.content).toContain("33.33%");
    expect(r.content).not.toContain("Stryker was here");
  });

  it("throws ToolExecutionError with no_data when authorizations data is null", async () => {
    globalThis.fetch = mockMultiUrl({
      authorizations: { object: "list", data: null, has_more: false },
      cards: { object: "list", data: [], has_more: false },
    });
    await expect(
      authorizationPatternAnalysisHandler({ analysis_mode: "spend_spike", created_gte: 1710000000 }, makeCtx()),
    ).rejects.toMatchObject({ code: "no_data", message: expect.stringContaining("IssuingAuthorization") });
  });
});
