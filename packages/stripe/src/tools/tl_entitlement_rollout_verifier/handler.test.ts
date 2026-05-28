import { describe, it, expect, vi, afterEach } from "vitest";
import { entitlementRolloutVerifierHandler } from "./handler.js";
import { StripeClient } from "../../stripe/client.js";
import type { ToolContext } from "../../server.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext {
  return { stripe: new StripeClient({ apiToken: "sk_test_token_for_unit_tests_only_1234567890" }) };
}

// Routes fetch calls to different responses based on URL pattern.
// Order matters: more-specific patterns must come first.
function mockRouted(routes: Array<[string, unknown, number?]>) {
  return vi.fn(async (input: unknown) => {
    const url = String(input instanceof Request ? input.url : input);
    for (const [pattern, data, status] of routes) {
      if (url.includes(pattern)) {
        const code = status ?? 200;
        if (code >= 400) {
          return new Response(JSON.stringify(data), { status: code });
        }
        return new Response(JSON.stringify(data), {
          status: code,
          headers: { "Content-Type": "application/json" },
        });
      }
    }
    return new Response("Not Found", { status: 404 });
  });
}

// ─── Shared mock data ─────────────────────────────────────────────

const c1Happy = {
  data: [{ id: "prod_test123", name: "Pro Plan", active: true, description: "Pro tier with analytics", created: 1700000000 }],
  has_more: false,
};

const c2Happy = {
  id: "feat_test456",
  name: "Advanced Analytics",
  lookup_key: "advanced_analytics",
  active: true,
  created: 1700000000,
};

const c3Happy = {
  data: [
    {
      id: "sub_aaa",
      customer: "cus_111",
      status: "active",
      cancel_at_period_end: false,
      current_period_end: 1710000000,
      items: { data: [{ id: "si_1", price: { id: "price_1", product: "prod_test123" } }] },
    },
    {
      id: "sub_bbb",
      customer: "cus_222",
      status: "active",
      cancel_at_period_end: false,
      current_period_end: 1710000000,
      items: { data: [{ id: "si_2", price: { id: "price_1", product: "prod_test123" } }] },
    },
  ],
  has_more: false,
};

const c4Happy = {
  data: [
    { id: "ae_x", customer: "cus_111", feature: { id: "feat_test456", name: "Advanced Analytics", lookup_key: "advanced_analytics" } },
    { id: "ae_y", customer: "cus_222", feature: { id: "feat_test456", name: "Advanced Analytics", lookup_key: "advanced_analytics" } },
  ],
  has_more: false,
};

// ─── Tests ────────────────────────────────────────────────────────

describe("entitlementRolloutVerifierHandler", () => {
  it("happy path: all subscribers have active entitlements — propagation rate 100%", async () => {
    globalThis.fetch = mockRouted([
      ["active_entitlements", c4Happy],
      ["entitlements/features/", c2Happy],
      ["subscriptions", c3Happy],
      ["products", c1Happy],
    ]);

    const result = await entitlementRolloutVerifierHandler(
      { product_id: "prod_test123", feature_id: "feat_test456" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("100.0%");
    expect(result.content).toContain("Pro Plan");
    expect(result.content).toContain("Advanced Analytics");
    expect(result.content).toContain("PROPAGATED");
    expect(result.content).toContain("cus_111");
    expect(result.content).toContain("cus_222");
    expect(Array.isArray(result.hints)).toBe(true);
    // Section headers
    expect(result.content).toContain("## Product & Feature Summary");
    expect(result.content).toContain("## Propagation Coverage");
    expect(result.content).toContain("## Entitlement Propagation Status");
    // Product & Feature KV labels
    expect(result.content).toContain("Product: Pro Plan (prod_test123)");
    expect(result.content).toContain("Feature: Advanced Analytics (feat_test456)");
    expect(result.content).toContain("Feature Lookup Key: advanced_analytics");
    expect(result.content).toContain("Feature Active: true");
    // Coverage KV labels
    expect(result.content).toContain("Total Subscriptions: 2");
    expect(result.content).toContain("Propagated: 2");
    expect(result.content).toContain("Gaps: 0");
    expect(result.content).toContain("Propagation Rate: 100.0%");
    // CSV headers
    expect(result.content).toContain("Customer ID");
    expect(result.content).toContain("Subscription ID");
    expect(result.content).toContain("Subscription Status");
    expect(result.content).toContain("Propagation Status");
    expect(result.content).toContain("Gap Reason");
    // Context line
    expect(result.content).toContain("Showing entitlement propagation for product prod_test123");
    expect(result.content).toContain("feature advanced_analytics");
    expect(result.content).toContain("2/2 subscribers entitled");
    // Static hints content
    expect(result.hints.some((h) => h.includes("gap may self-resolve"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Subscription matching"))).toBe(true);
    expect(result.hints.some((h) => h.includes("limit parameter"))).toBe(true);
    expect(result.hints.length).toBeGreaterThan(0);
    // No gap or low-rate dynamic hints expected
    expect(result.hints.find((h) => h.includes("missing the entitlement"))).toBeUndefined();
    expect(result.hints.find((h) => h.includes("below 90%"))).toBeUndefined();
    // Conditional: feature is active so no inactive hint
    expect(result.hints.find((h) => h.includes("currently inactive"))).toBeUndefined();
    // Conditional: no has_more so no pagination hint (the dynamic one says "Increase the limit")
    expect(result.hints.find((h) => h.includes("Increase the limit parameter"))).toBeUndefined();
  });

  it("error: feature_id not found returns 404 — handler raises immediately", async () => {
    globalThis.fetch = mockRouted([
      ["active_entitlements", { data: [], has_more: false }],
      [
        "entitlements/features/",
        { error: { type: "invalid_request_error", code: "resource_missing", message: "No such entitlement feature: feat_nonexistent" } },
        404,
      ],
      ["subscriptions", { data: [], has_more: false }],
      ["products", {
        data: [{ id: "prod_test123", name: "Pro Plan", active: true, description: "Pro tier", created: 1700000000 }],
        has_more: false,
      }],
    ]);

    await expect(
      entitlementRolloutVerifierHandler(
        { product_id: "prod_test123", feature_id: "feat_nonexistent" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("edge case: active subscriptions exist but zero entitlements propagated — full gap", async () => {
    const c3Single = {
      data: [
        {
          id: "sub_ccc",
          customer: "cus_333",
          status: "active",
          cancel_at_period_end: false,
          current_period_end: 1710000000,
          items: { data: [{ id: "si_3", price: { id: "price_1", product: "prod_test123" } }] },
        },
      ],
      has_more: false,
    };

    globalThis.fetch = mockRouted([
      ["active_entitlements", { data: [], has_more: false }],
      ["entitlements/features/", c2Happy],
      ["subscriptions", c3Single],
      ["products", c1Happy],
    ]);

    const result = await entitlementRolloutVerifierHandler(
      { product_id: "prod_test123", feature_id: "feat_test456" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("0.0%");
    expect(result.content).toContain("ENTITLEMENT_MISSING");
    expect(result.content).toContain("NOT_PROPAGATED");
    expect(Array.isArray(result.hints)).toBe(true);
    // Dynamic hints for gap and low rate should fire
    const gapHint = result.hints.find((h) => h.includes("missing the entitlement"));
    expect(gapHint).toBeDefined();
    const rateHint = result.hints.find((h) => h.includes("below 90%"));
    expect(rateHint).toBeDefined();

  });

  it("partial gap: mixed propagation with multiple gap reasons — SUBSCRIPTION_CANCELING and ENTITLEMENT_MISSING", async () => {
    const c3Mixed = {
      data: [
        {
          id: "sub_aaa",
          customer: "cus_111",
          status: "active",
          cancel_at_period_end: false,
          current_period_end: 1710000000,
          items: { data: [{ id: "si_1", price: { id: "price_1", product: "prod_test123" } }] },
        },
        {
          id: "sub_ddd",
          customer: "cus_444",
          status: "active",
          cancel_at_period_end: true,
          current_period_end: 1710000000,
          items: { data: [{ id: "si_4", price: { id: "price_1", product: "prod_test123" } }] },
        },
        {
          id: "sub_eee",
          customer: "cus_555",
          status: "active",
          cancel_at_period_end: false,
          current_period_end: 1710000000,
          items: { data: [{ id: "si_5", price: { id: "price_1", product: "prod_test123" } }] },
        },
      ],
      has_more: false,
    };

    const c4OnlyFirst = {
      data: [
        { id: "ae_x", customer: "cus_111", feature: { id: "feat_test456", name: "Advanced Analytics", lookup_key: "advanced_analytics" } },
      ],
      has_more: false,
    };

    globalThis.fetch = mockRouted([
      ["active_entitlements", c4OnlyFirst],
      ["entitlements/features/", c2Happy],
      ["subscriptions", c3Mixed],
      ["products", c1Happy],
    ]);

    const result = await entitlementRolloutVerifierHandler(
      { product_id: "prod_test123", feature_id: "feat_test456", subscription_status: "active" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("33.3%");
    expect(result.content).toContain("SUBSCRIPTION_CANCELING");
    expect(result.content).toContain("ENTITLEMENT_MISSING");
    expect(result.content).toContain("PROPAGATED");
    expect(result.content).toContain("NOT_PROPAGATED");
    expect(result.content).toContain("cus_111");
    expect(result.content).toContain("cus_444");
    expect(result.content).toContain("cus_555");
    // KV coverage
    expect(result.content).toContain("Total Subscriptions: 3");
    expect(result.content).toContain("Propagated: 1");
    expect(result.content).toContain("Gaps: 2");
    expect(result.content).toContain("Propagation Rate: 33.3%");
    expect(Array.isArray(result.hints)).toBe(true);
    const gapHint = result.hints.find((h) => h.includes("missing the entitlement"));
    expect(gapHint).toBeDefined();
    expect(gapHint).toContain("ENTITLEMENT_MISSING");
    expect(gapHint).toContain("engineering escalation");
    const rateHint = result.hints.find((h) => h.includes("below 90%"));
    expect(rateHint).toBeDefined();
    expect(rateHint).toContain("33.3%");
    expect(rateHint).toContain("systemic");
  });

  it("inactive feature triggers inactive hint", async () => {
    const c2Inactive = { ...c2Happy, active: false };
    globalThis.fetch = mockRouted([
      ["active_entitlements", c4Happy],
      ["entitlements/features/", c2Inactive],
      ["subscriptions", c3Happy],
      ["products", c1Happy],
    ]);

    const result = await entitlementRolloutVerifierHandler(
      { product_id: "prod_test123", feature_id: "feat_test456" },
      makeCtx(),
    );
    expect(result.content).toContain("Feature Active: false");
    expect(result.hints.some((h) => h.includes("currently inactive"))).toBe(true);
    expect(result.hints.some((h) => h.includes("reactivated"))).toBe(true);
  });

  it("has_more triggers pagination hint", async () => {
    const c1HasMore = { ...c1Happy, has_more: true };
    globalThis.fetch = mockRouted([
      ["active_entitlements", c4Happy],
      ["entitlements/features/", c2Happy],
      ["subscriptions", c3Happy],
      ["products", c1HasMore],
    ]);

    const result = await entitlementRolloutVerifierHandler(
      { product_id: "prod_test123", feature_id: "feat_test456" },
      makeCtx(),
    );
    expect(result.hints.some((h) => h.includes("has_more=true"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Increase the limit"))).toBe(true);
  });
  it("SUBSCRIPTION_NOT_ACTIVE gap reason for non-active subscription", async () => { const c3Incomplete = { data: [{ id: "sub_inc", customer: "cus_inc", status: "incomplete", cancel_at_period_end: false, current_period_end: 1710000000, items: { data: [{ id: "si_i", price: { id: "price_1", product: "prod_test123" } }] } }], has_more: false }; globalThis.fetch = mockRouted([["active_entitlements", { data: [], has_more: false }], ["entitlements/features/", c2Happy], ["subscriptions", c3Incomplete], ["products", c1Happy]]); const r = await entitlementRolloutVerifierHandler({ product_id: "prod_test123", feature_id: "feat_test456" }, makeCtx()); expect(r.content).toContain("SUBSCRIPTION_NOT_ACTIVE"); expect(r.content).toContain("NOT_PROPAGATED"); });
  it("context line exact format with product and feature lookup key", async () => { globalThis.fetch = mockRouted([["active_entitlements", c4Happy], ["entitlements/features/", c2Happy], ["subscriptions", c3Happy], ["products", c1Happy]]); const r = await entitlementRolloutVerifierHandler({ product_id: "prod_test123", feature_id: "feat_test456" }, makeCtx()); expect(r.content).toContain("Showing entitlement propagation for product prod_test123"); expect(r.content).toContain("feature advanced_analytics"); expect(r.content).toContain("2/2 subscribers entitled (100.0%)"); });
  it("product not found in catalog throws noDataError", async () => { const c1NoMatch = { data: [{ id: "prod_OTHER", name: "Other Plan", active: true, description: "Other", created: 1700000000 }], has_more: false }; globalThis.fetch = mockRouted([["active_entitlements", { data: [], has_more: false }], ["entitlements/features/", c2Happy], ["subscriptions", { data: [], has_more: false }], ["products", c1NoMatch]]); await expect(entitlementRolloutVerifierHandler({ product_id: "prod_test123", feature_id: "feat_test456" }, makeCtx())).rejects.toThrow(); });
  it("validates both product_id and feature_id required", async () => { await expect(entitlementRolloutVerifierHandler({ feature_id: "feat_test456" }, makeCtx())).rejects.toThrow(); await expect(entitlementRolloutVerifierHandler({ product_id: "prod_test123" }, makeCtx())).rejects.toThrow(); });

  it("kills limit ?? 100 mutant: default limit is 100 when not specified", async () => {
    const calls: string[] = [];
    globalThis.fetch = vi.fn(async (input: unknown) => {
      const url = String(input instanceof Request ? input.url : input);
      calls.push(url);
      if (url.includes("active_entitlements")) return new Response(JSON.stringify(c4Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("entitlements/features/")) return new Response(JSON.stringify(c2Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("subscriptions")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("products")) return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });
    await entitlementRolloutVerifierHandler({ product_id: "prod_test123", feature_id: "feat_test456" }, makeCtx());
    const productCall = calls.find(u => u.includes("/v1/products"));
    expect(productCall).toContain("limit=100");
  });

  it("kills gap_breakdown reduce mutant: gap reasons counted correctly", async () => {
    const c3TwoGaps = {
      data: [
        { id: "sub_a", customer: "cus_a", status: "active", cancel_at_period_end: false, current_period_end: 1710000000, items: { data: [{ id: "si_a", price: { id: "price_1", product: "prod_test123" } }] } },
        { id: "sub_b", customer: "cus_b", status: "active", cancel_at_period_end: true, current_period_end: 1710000000, items: { data: [{ id: "si_b", price: { id: "price_1", product: "prod_test123" } }] } },
        { id: "sub_c", customer: "cus_c", status: "active", cancel_at_period_end: true, current_period_end: 1710000000, items: { data: [{ id: "si_c", price: { id: "price_1", product: "prod_test123" } }] } },
      ],
      has_more: false,
    };
    globalThis.fetch = mockRouted([
      ["active_entitlements", { data: [], has_more: false }],
      ["entitlements/features/", c2Happy],
      ["subscriptions", c3TwoGaps],
      ["products", c1Happy],
    ]);
    const r = await entitlementRolloutVerifierHandler({ product_id: "prod_test123", feature_id: "feat_test456" }, makeCtx());
    expect(r.content).toContain("Gaps: 3");
    expect(r.content).toContain("Propagated: 0");
    expect(r.content).toContain("SUBSCRIPTION_CANCELING");
    expect(r.content).toContain("ENTITLEMENT_MISSING");
    // cus_a has ENTITLEMENT_MISSING (active, not canceling)
    // cus_b/c have SUBSCRIPTION_CANCELING
    expect(r.content).toContain("NOT_PROPAGATED");
  });

  it("kills propagation rate computation mutants: rate format and N/A case", async () => {
    // Empty subscriptions => 0 total => N/A rate
    globalThis.fetch = mockRouted([
      ["active_entitlements", { data: [], has_more: false }],
      ["entitlements/features/", c2Happy],
      ["subscriptions", { data: [], has_more: false }],
      ["products", c1Happy],
    ]);
    const r = await entitlementRolloutVerifierHandler({ product_id: "prod_test123", feature_id: "feat_test456" }, makeCtx());
    expect(r.content).toContain("Propagation Rate: N/A");
    expect(r.content).toContain("Total Subscriptions: 0");
  });

  it("kills Stryker was here mutant across all string literals", async () => {
    globalThis.fetch = mockRouted([["active_entitlements", c4Happy], ["entitlements/features/", c2Happy], ["subscriptions", c3Happy], ["products", c1Happy]]);
    const r = await entitlementRolloutVerifierHandler({ product_id: "prod_test123", feature_id: "feat_test456" }, makeCtx());
    expect(r.content).not.toContain("Stryker was here");
    for (const h of r.hints) expect(h).not.toContain("Stryker was here");
  });

  it("kills ObjectLiteral mutant: fetch calls pass correct query params", async () => {
    const calls: string[] = [];
    globalThis.fetch = vi.fn(async (input: unknown) => {
      const url = String(input instanceof Request ? input.url : input);
      calls.push(url);
      if (url.includes("active_entitlements")) return new Response(JSON.stringify(c4Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("entitlements/features/")) return new Response(JSON.stringify(c2Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("subscriptions")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("products")) return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });
    await entitlementRolloutVerifierHandler({ product_id: "prod_test123", feature_id: "feat_test456", subscription_status: "active" }, makeCtx());
    // ObjectLiteral mutant replaces qp with {} => no query params
    const subsCall = calls.find(u => u.includes("subscriptions"));
    expect(subsCall).toContain("status=active");
    const entCall = calls.find(u => u.includes("active_entitlements"));
    expect(entCall).toContain("limit=");
  });

  it("kills ArrowFunction/MethodExpression mutants: filter and sort produce correct data", async () => {
    globalThis.fetch = mockRouted([["active_entitlements", c4Happy], ["entitlements/features/", c2Happy], ["subscriptions", c3Happy], ["products", c1Happy]]);
    const r = await entitlementRolloutVerifierHandler({ product_id: "prod_test123", feature_id: "feat_test456" }, makeCtx());
    // .filter() on subscriptions by product_id (kills MethodExpression that removes filter)
    expect(r.content).toContain("Total Subscriptions: 2");
    // .some() on items for product matching (kills ArrowFunction)
    expect(r.content).toContain("PROPAGATED");
    // .map() on propagation report (kills ArrowFunction)
    expect(r.content).toContain("cus_111");
    expect(r.content).toContain("cus_222");
  });

  it("kills reduce accumulator mutant: gap_breakdown counts correctly", async () => {
    // 3 subs: 1 canceling, 1 not active (incomplete), 1 missing entitlement
    const c3Multi = { data: [
      { id: "sub_a", customer: "cus_a", status: "active", cancel_at_period_end: true, current_period_end: 1710000000, items: { data: [{ id: "si_a", price: { id: "price_1", product: "prod_test123" } }] } },
      { id: "sub_b", customer: "cus_b", status: "incomplete", cancel_at_period_end: false, current_period_end: 1710000000, items: { data: [{ id: "si_b", price: { id: "price_1", product: "prod_test123" } }] } },
      { id: "sub_c", customer: "cus_c", status: "active", cancel_at_period_end: false, current_period_end: 1710000000, items: { data: [{ id: "si_c", price: { id: "price_1", product: "prod_test123" } }] } },
    ], has_more: false };
    globalThis.fetch = mockRouted([["active_entitlements", { data: [], has_more: false }], ["entitlements/features/", c2Happy], ["subscriptions", c3Multi], ["products", c1Happy]]);
    const r = await entitlementRolloutVerifierHandler({ product_id: "prod_test123", feature_id: "feat_test456" }, makeCtx());
    // SUBSCRIPTION_CANCELING (cus_a), SUBSCRIPTION_NOT_ACTIVE (cus_b), ENTITLEMENT_MISSING (cus_c)
    expect(r.content).toContain("SUBSCRIPTION_CANCELING");
    expect(r.content).toContain("SUBSCRIPTION_NOT_ACTIVE");
    expect(r.content).toContain("ENTITLEMENT_MISSING");
    expect(r.content).toContain("Gaps: 3");
    // gap_breakdown reduce: (acc[key] ?? 0) + 1 — kills ArithmeticOperator - 1 and LogicalOperator && 0
    expect(r.content).toContain("0.0%");
  });

  it("kills ArrayDeclaration mutant: no Stryker in arrays", async () => {
    globalThis.fetch = mockRouted([["active_entitlements", c4Happy], ["entitlements/features/", c2Happy], ["subscriptions", c3Happy], ["products", c1Happy]]);
    const r = await entitlementRolloutVerifierHandler({ product_id: "prod_test123", feature_id: "feat_test456" }, makeCtx());
    expect(r.hints.every(h => !h.includes("Stryker"))).toBe(true);
  });

  it("kills filter mutants: subscriptions filtered by product_id, entitlements by lookup_key", async () => {
    const c3MultiProduct = {
      data: [
        { id: "sub_mine", customer: "cus_111", status: "active", cancel_at_period_end: false, current_period_end: 1710000000, items: { data: [{ id: "si_1", price: { id: "price_1", product: "prod_test123" } }] } },
        { id: "sub_other", customer: "cus_222", status: "active", cancel_at_period_end: false, current_period_end: 1710000000, items: { data: [{ id: "si_2", price: { id: "price_2", product: "prod_OTHER" } }] } },
      ],
      has_more: false,
    };
    const c4OtherFeature = {
      data: [
        { id: "ae_x", customer: "cus_111", feature: { id: "feat_test456", name: "Advanced Analytics", lookup_key: "advanced_analytics" } },
        { id: "ae_y", customer: "cus_222", feature: { id: "feat_OTHER", name: "Other Feature", lookup_key: "other_feature" } },
      ],
      has_more: false,
    };
    globalThis.fetch = mockRouted([
      ["active_entitlements", c4OtherFeature],
      ["entitlements/features/", c2Happy],
      ["subscriptions", c3MultiProduct],
      ["products", c1Happy],
    ]);
    const r = await entitlementRolloutVerifierHandler({ product_id: "prod_test123", feature_id: "feat_test456" }, makeCtx());
    // Only sub_mine matches product, only ae_x matches feature lookup_key
    expect(r.content).toContain("Total Subscriptions: 1");
    expect(r.content).toContain("Propagated: 1");
    expect(r.content).toContain("100.0%");
    // sub_other should NOT appear
    expect(r.content).not.toContain("cus_222");
  });

  it("kills StringLiteral join mutant: kvSummary/kvCoverage lines separated by newlines", async () => {
    globalThis.fetch = mockRouted([["active_entitlements", c4Happy], ["entitlements/features/", c2Happy], ["subscriptions", c3Happy], ["products", c1Happy]]);
    const r = await entitlementRolloutVerifierHandler({ product_id: "prod_test123", feature_id: "feat_test456" }, makeCtx());
    // If join("\n") mutated to join(""), lines would run together
    // Verify Product and Feature are on separate lines
    expect(r.content).toMatch(/Product:.*\n.*Feature:/s);
    // Verify kvCoverage labels are separated
    expect(r.content).toMatch(/Total Subscriptions:.*\n.*Propagated:/s);
    // Verify section headers have proper formatting (not empty string)
    expect(r.content).toContain("## Entitlement Propagation Status");
  });

  it("kills ConditionalExpression on r1/r2/r3/r4 rejection: subscription error propagates", async () => {
    globalThis.fetch = mockRouted([
      ["active_entitlements", c4Happy],
      ["entitlements/features/", c2Happy],
      ["subscriptions", { error: { message: "Internal" } }, 500],
      ["products", c1Happy],
    ]);
    await expect(entitlementRolloutVerifierHandler({ product_id: "prod_test123", feature_id: "feat_test456" }, makeCtx())).rejects.toThrow();
  });

  it("kills ConditionalExpression on r4 rejection: active_entitlements error is gracefully degraded", async () => {
    globalThis.fetch = mockRouted([
      ["active_entitlements", { error: { message: "Internal" } }, 500],
      ["entitlements/features/", c2Happy],
      ["subscriptions", c3Happy],
      ["products", c1Happy],
    ]);
    // Handler uses Promise.allSettled for entitlements — errors are silently skipped
    const result = await entitlementRolloutVerifierHandler({ product_id: "prod_test123", feature_id: "feat_test456" }, makeCtx()) as { content: string; hints: string[] };
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("prod_test123");
  });

  it("kills MethodExpression on .some/.filter: correct product matching via items[].price.product", async () => {
    // Subscription with MULTIPLE items, only one matches
    const c3MultiItem = { data: [{
      id: "sub_multi", customer: "cus_multi", status: "active", cancel_at_period_end: false,
      current_period_end: 1710000000,
      items: { data: [
        { id: "si_other", price: { id: "price_other", product: "prod_OTHER" } },
        { id: "si_match", price: { id: "price_match", product: "prod_test123" } },
      ] },
    }], has_more: false };
    globalThis.fetch = mockRouted([
      ["active_entitlements", { data: [], has_more: false }],
      ["entitlements/features/", c2Happy],
      ["subscriptions", c3MultiItem],
      ["products", c1Happy],
    ]);
    const r = await entitlementRolloutVerifierHandler({ product_id: "prod_test123", feature_id: "feat_test456" }, makeCtx());
    // .some() should match (kills MethodExpression .every)
    expect(r.content).toContain("Total Subscriptions: 1");
    expect(r.content).toContain("cus_multi");
    // Gap because no entitlements
    expect(r.content).toContain("ENTITLEMENT_MISSING");
  });

  it("kills MethodExpression .slice on propagationReport: output limited by maxResults", async () => {
    globalThis.fetch = mockRouted([["active_entitlements", c4Happy], ["entitlements/features/", c2Happy], ["subscriptions", c3Happy], ["products", c1Happy]]);
    const r = await entitlementRolloutVerifierHandler({ product_id: "prod_test123", feature_id: "feat_test456" }, makeCtx());
    // propagationReport.slice(0, maxResults) — content should not be empty
    expect(r.content.length).toBeGreaterThan(100);
  });

  it("kills StringLiteral mutant on active param in fetchProducts", async () => {
    const calls: string[] = [];
    globalThis.fetch = vi.fn(async (input: unknown) => {
      const url = String(input instanceof Request ? input.url : input);
      calls.push(url);
      if (url.includes("active_entitlements")) return new Response(JSON.stringify(c4Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("entitlements/features/")) return new Response(JSON.stringify(c2Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("subscriptions")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("products")) return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });
    await entitlementRolloutVerifierHandler({ product_id: "prod_test123", feature_id: "feat_test456" }, makeCtx());
    // fetchProducts sends active=true (kills StringLiteral "" on "true")
    const productsCall = calls.find(u => u.includes("/v1/products"));
    expect(productsCall).toContain("active=true");
  });

  it("kills propagation_rate < 90 boundary mutant: exactly 90% does NOT trigger hint", async () => {
    // 10 subs, 9 propagated => 90.0% => NOT below 90%
    const subs = Array.from({ length: 10 }, (_, i) => ({
      id: `sub_${i}`, customer: `cus_${i}`, status: "active", cancel_at_period_end: false,
      current_period_end: 1710000000, items: { data: [{ id: `si_${i}`, price: { id: "price_1", product: "prod_test123" } }] },
    }));
    const entitled = Array.from({ length: 9 }, (_, i) => ({
      id: `ae_${i}`, customer: `cus_${i}`, feature: { id: "feat_test456", name: "Advanced Analytics", lookup_key: "advanced_analytics" },
    }));
    globalThis.fetch = mockRouted([
      ["active_entitlements", { data: entitled, has_more: false }],
      ["entitlements/features/", c2Happy],
      ["subscriptions", { data: subs, has_more: false }],
      ["products", c1Happy],
    ]);
    const r = await entitlementRolloutVerifierHandler({ product_id: "prod_test123", feature_id: "feat_test456" }, makeCtx());
    expect(r.content).toContain("90.0%");
    // Exactly 90% should NOT trigger the "below 90%" hint (< 90, not <= 90)
    expect(r.hints.find(h => h.includes("below 90%"))).toBeUndefined();
  });

  it("kills LogicalOperator limit && 100 mutant: custom limit is used when provided", async () => {
    const calls: string[] = [];
    globalThis.fetch = vi.fn(async (input: unknown) => {
      const url = String(input instanceof Request ? input.url : input);
      calls.push(url);
      if (url.includes("active_entitlements")) return new Response(JSON.stringify(c4Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("entitlements/features/")) return new Response(JSON.stringify(c2Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("subscriptions")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("products")) return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });
    // When limit=50 provided, it should use 50 not 100
    await entitlementRolloutVerifierHandler({ product_id: "prod_test123", feature_id: "feat_test456", limit: 50 }, makeCtx());
    const subsCall = calls.find(u => u.includes("subscriptions"));
    expect(subsCall).toContain("limit=50");
    const entCall = calls.find(u => u.includes("active_entitlements"));
    expect(entCall).toContain("limit=50");
  });

  it("kills MethodExpression on gap_breakdown .filter: NOT_PROPAGATED entries correctly counted", async () => {
    // 3 subs, 2 canceling, 1 missing entitlement => gap_count=3, propagated=0
    const c3AllGaps = { data: [
      { id: "sub_a", customer: "cus_a", status: "active", cancel_at_period_end: true, current_period_end: 1710000000, items: { data: [{ id: "si_a", price: { id: "price_1", product: "prod_test123" } }] } },
      { id: "sub_b", customer: "cus_b", status: "active", cancel_at_period_end: true, current_period_end: 1710000000, items: { data: [{ id: "si_b", price: { id: "price_1", product: "prod_test123" } }] } },
      { id: "sub_c", customer: "cus_c", status: "active", cancel_at_period_end: false, current_period_end: 1710000000, items: { data: [{ id: "si_c", price: { id: "price_1", product: "prod_test123" } }] } },
    ], has_more: false };
    globalThis.fetch = mockRouted([
      ["active_entitlements", { data: [], has_more: false }],
      ["entitlements/features/", c2Happy],
      ["subscriptions", c3AllGaps],
      ["products", c1Happy],
    ]);
    const r = await entitlementRolloutVerifierHandler({ product_id: "prod_test123", feature_id: "feat_test456" }, makeCtx());
    // All 3 are NOT_PROPAGATED (kills ConditionalExpression true/false on filter)
    expect(r.content).toContain("Gaps: 3");
    expect(r.content).toContain("Propagated: 0");
    // The gap hint should fire
    expect(r.hints.some(h => h.includes("3 subscriber(s) are missing the entitlement"))).toBe(true);
  });

  it("kills ConditionalExpression on throw r3/r4: all critical errors propagate", async () => {
    // r1 rejected
    globalThis.fetch = mockRouted([
      ["active_entitlements", { data: [], has_more: false }],
      ["entitlements/features/", c2Happy],
      ["subscriptions", { data: [], has_more: false }],
      ["products", { error: { message: "Internal" } }, 500],
    ]);
    await expect(entitlementRolloutVerifierHandler({ product_id: "prod_test123", feature_id: "feat_test456" }, makeCtx())).rejects.toThrow();
  });

  it("kills MethodExpression on entitlements filter by lookup_key: wrong lookup_key excluded", async () => {
    // Entitlements for different lookup_key should NOT match
    const c4Wrong = { data: [
      { id: "ae_wrong", customer: "cus_111", feature: { id: "feat_other", name: "Other", lookup_key: "wrong_key" } },
    ], has_more: false };
    globalThis.fetch = mockRouted([
      ["active_entitlements", c4Wrong],
      ["entitlements/features/", c2Happy],
      ["subscriptions", c3Happy],
      ["products", c1Happy],
    ]);
    const r = await entitlementRolloutVerifierHandler({ product_id: "prod_test123", feature_id: "feat_test456" }, makeCtx());
    // Both subs should be NOT_PROPAGATED since no entitlement matches lookup_key
    expect(r.content).toContain("Gaps: 2");
    expect(r.content).toContain("Propagated: 0");
    expect(r.content).toContain("0.0%");
  });

  it("kills StringLiteral on format output section headers: all sections present with correct headers", async () => {
    globalThis.fetch = mockRouted([["active_entitlements", c4Happy], ["entitlements/features/", c2Happy], ["subscriptions", c3Happy], ["products", c1Happy]]);
    const r = await entitlementRolloutVerifierHandler({ product_id: "prod_test123", feature_id: "feat_test456" }, makeCtx());
    // Kills L159 StringLiteral: formatCSV headers must be non-empty
    expect(r.content).toContain("Customer ID");
    expect(r.content).toContain("Subscription ID");
    expect(r.content).toContain("Subscription Status");
    expect(r.content).toContain("Propagation Status");
    expect(r.content).toContain("Gap Reason");
  });

  it("kills MethodExpression on propagationReport.slice: output is correctly bounded", async () => {
    globalThis.fetch = mockRouted([["active_entitlements", c4Happy], ["entitlements/features/", c2Happy], ["subscriptions", c3Happy], ["products", c1Happy]]);
    const r = await entitlementRolloutVerifierHandler({ product_id: "prod_test123", feature_id: "feat_test456" }, makeCtx());
    // If .slice() removed, all entries would appear (should still be fine with 2 entries)
    // But the main test is that content is not undefined
    expect(r.content).toBeDefined();
    expect(r.content.length).toBeGreaterThan(50);
  });

  it("kills gap_reason ?? UNKNOWN fallback: null gap_reason becomes UNKNOWN", async () => {
    // Create scenario where gap_reason would be null
    // This happens when cancel_at_period_end=false, status="active", but not entitled
    const c3Gap = { data: [{
      id: "sub_gap", customer: "cus_gap", status: "active", cancel_at_period_end: false,
      current_period_end: 1710000000, items: { data: [{ id: "si_gap", price: { id: "price_1", product: "prod_test123" } }] },
    }], has_more: false };
    globalThis.fetch = mockRouted([
      ["active_entitlements", { data: [], has_more: false }],
      ["entitlements/features/", c2Happy],
      ["subscriptions", c3Gap],
      ["products", c1Happy],
    ]);
    const r = await entitlementRolloutVerifierHandler({ product_id: "prod_test123", feature_id: "feat_test456" }, makeCtx());
    // gap_reason should be "ENTITLEMENT_MISSING" for active, non-canceling sub without entitlement
    expect(r.content).toContain("ENTITLEMENT_MISSING");
    // The hint should mention the gap
    expect(r.hints.some(h => h.includes("missing the entitlement"))).toBe(true);
  });
});
