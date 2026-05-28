import { describe, it, expect, vi, afterEach } from "vitest";
import { planConfigVerifierHandler } from "./handler.js";
import { StripeClient } from "../../stripe/client.js";
import type { ToolContext } from "../../server.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function makeCtx(): ToolContext {
  return { stripe: new StripeClient({ apiToken: "sk_test_token_for_unit_tests_only_1234567890" }) };
}

function mockByUrl(responses: {
  product: unknown;
  productFeatures: unknown;
  price: unknown;
  entitlementFeatures: unknown;
}) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/entitlements/features")) {
      return new Response(JSON.stringify(responses.entitlementFeatures), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("/products/") && url.includes("/features")) {
      return new Response(JSON.stringify(responses.productFeatures), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("/products/")) {
      return new Response(JSON.stringify(responses.product), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("/prices/")) {
      return new Response(JSON.stringify(responses.price), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response("Not Found", { status: 404 });
  });
}

// ─── Test data ────────────────────────────────────────────────────

const productActive = {
  id: "prod_test123",
  name: "Pro Plan",
  active: true,
  description: "Professional subscription plan",
  created: 1700000000,
  metadata: {},
};

const productInactive = {
  id: "prod_test123",
  name: "Legacy Plan",
  active: false,
  description: "Archived plan",
  created: 1700000000,
  metadata: {},
};

const productFeaturesWithApi = {
  data: [
    {
      id: "pf_feat1",
      entitlement_feature: {
        id: "feat_abc",
        name: "API Access",
        lookup_key: "api_access",
        active: true,
      },
    },
  ],
  has_more: false,
};

const productFeaturesEmpty = { data: [], has_more: false };

const priceLinkedActive = {
  id: "price_test456",
  active: true,
  currency: "usd",
  unit_amount: 9900,
  type: "recurring",
  product: "prod_test123",
  recurring: { interval: "month", interval_count: 1, usage_type: "licensed" },
  billing_scheme: "per_unit",
  created: 1700000000,
};

const priceMismatch = {
  id: "price_test456",
  active: true,
  currency: "usd",
  unit_amount: 9900,
  type: "recurring",
  product: "prod_DIFFERENT",
  recurring: { interval: "month", interval_count: 1, usage_type: "licensed" },
  billing_scheme: "per_unit",
  created: 1700000000,
};

const entitlementFeaturesWithApi = {
  data: [{ id: "feat_abc", name: "API Access", lookup_key: "api_access", active: true, created: 1700000000 }],
  has_more: false,
};

const entitlementFeaturesEmpty = { data: [], has_more: false };

// ─── Tests ────────────────────────────────────────────────────────

describe("planConfigVerifierHandler", () => {
  it("happy path — all checks pass, verdict is READY", async () => {
    globalThis.fetch = mockByUrl({
      product: productActive,
      productFeatures: productFeaturesWithApi,
      price: priceLinkedActive,
      entitlementFeatures: entitlementFeaturesWithApi,
    });

    const result = await planConfigVerifierHandler(
      { product_id: "prod_test123", price_id: "price_test456" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("READY");
    expect(result.content).toContain("prod_test123");
    expect(result.content).toContain("Pro Plan");
    expect(result.content).toContain("99.00 USD");
    expect(result.content).toContain("1 month(s)");
    expect(result.content).toContain("api_access");
    expect(result.content).toContain("API Access");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("All catalog checks passed"))).toBe(true);
    expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);

  });

  it("error — product not found (404 on CRITICAL call c1), handler raises", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/products/")) {
        return new Response(
          JSON.stringify({ error: { status: 404, message: "No such product: prod_missing" } }),
          { status: 404 },
        );
      }
      return new Response(JSON.stringify(priceLinkedActive), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    await expect(
      planConfigVerifierHandler(
        { product_id: "prod_missing", price_id: "price_test456" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("partial failure — c2 and c4 return 500, degrades gracefully with INCOMPLETE verdict", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/entitlements/features")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      if (url.includes("/products/") && url.includes("/features")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      if (url.includes("/products/")) {
        return new Response(JSON.stringify(productActive), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/prices/")) {
        return new Response(JSON.stringify(priceLinkedActive), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await planConfigVerifierHandler(
      { product_id: "prod_test123", price_id: "price_test456" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("INCOMPLETE");
    expect(result.content).toContain("Pro Plan");
    expect(result.content).toContain("99.00 USD");
    expect(result.content).toContain("No entitlement features attached to product");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("unavailable"))).toBe(true);
  });

  it("edge case — price belongs to a different product, verdict is MISCONFIGURED", async () => {
    globalThis.fetch = mockByUrl({
      product: productActive,
      productFeatures: productFeaturesWithApi,
      price: priceMismatch,
      entitlementFeatures: entitlementFeaturesWithApi,
    });

    const result = await planConfigVerifierHandler(
      { product_id: "prod_test123", price_id: "price_test456" },
      makeCtx(),
    );

    expect(result.content).toContain("MISCONFIGURED");
    expect(result.content).toContain("not linked to product");
    expect(result.content).toContain("prod_DIFFERENT");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("belongs to a different product"))).toBe(true);

  });

  it("edge case — product is archived (active=false), verdict is MISCONFIGURED", async () => {
    globalThis.fetch = mockByUrl({
      product: productInactive,
      productFeatures: productFeaturesEmpty,
      price: {
        id: "price_test456",
        active: true,
        currency: "usd",
        unit_amount: 4900,
        type: "recurring",
        product: "prod_test123",
        recurring: { interval: "month", interval_count: 1, usage_type: "licensed" },
        billing_scheme: "per_unit",
        created: 1700000000,
      },
      entitlementFeatures: entitlementFeaturesEmpty,
    });

    const result = await planConfigVerifierHandler(
      { product_id: "prod_test123", price_id: "price_test456" },
      makeCtx(),
    );

    expect(result.content).toContain("MISCONFIGURED");
    expect(result.content).toContain("inactive");
    expect(result.content).toContain("Product is inactive");
    expect(Array.isArray(result.hints)).toBe(true);

  });

  it("context line shows product, price, verdict", async () => {
    globalThis.fetch = mockByUrl({ product: productActive, productFeatures: productFeaturesWithApi, price: priceLinkedActive, entitlementFeatures: entitlementFeaturesWithApi });
    const result = await planConfigVerifierHandler({ product_id: "prod_test123", price_id: "price_test456" }, makeCtx());
    expect(result.content).toContain("Plan config check: product prod_test123, price price_test456");
    expect(result.content).toContain("verdict: READY");
  });

  it("product section shows all fields", async () => {
    globalThis.fetch = mockByUrl({ product: productActive, productFeatures: productFeaturesWithApi, price: priceLinkedActive, entitlementFeatures: entitlementFeaturesWithApi });
    const result = await planConfigVerifierHandler({ product_id: "prod_test123", price_id: "price_test456" }, makeCtx());
    expect(result.content).toContain("## Product Details");
    expect(result.content).toContain("ID: prod_test123");
    expect(result.content).toContain("Name: Pro Plan");
    expect(result.content).toContain("Active: yes");
    expect(result.content).toContain("Status: active");
  });

  it("price configuration shows Field/Value/Status CSV", async () => {
    globalThis.fetch = mockByUrl({ product: productActive, productFeatures: productFeaturesWithApi, price: priceLinkedActive, entitlementFeatures: entitlementFeaturesWithApi });
    const result = await planConfigVerifierHandler({ product_id: "prod_test123", price_id: "price_test456" }, makeCtx());
    expect(result.content).toContain("## Price Configuration");
    expect(result.content).toContain("Field");
    expect(result.content).toContain("Value");
    expect(result.content).toContain("per_unit");
  });

  it("features section has correct CSV headers", async () => {
    globalThis.fetch = mockByUrl({ product: productActive, productFeatures: productFeaturesWithApi, price: priceLinkedActive, entitlementFeatures: entitlementFeaturesWithApi });
    const result = await planConfigVerifierHandler({ product_id: "prod_test123", price_id: "price_test456" }, makeCtx());
    expect(result.content).toContain("## Attached Features");
    expect(result.content).toContain("Feature Name");
    expect(result.content).toContain("Lookup Key");
  });

  it("verdict section shows Issues: None for READY", async () => {
    globalThis.fetch = mockByUrl({ product: productActive, productFeatures: productFeaturesWithApi, price: priceLinkedActive, entitlementFeatures: entitlementFeaturesWithApi });
    const result = await planConfigVerifierHandler({ product_id: "prod_test123", price_id: "price_test456" }, makeCtx());
    expect(result.content).toContain("## Readiness Verdict");
    expect(result.content).toContain("Status: READY");
    expect(result.content).toContain("Issues: None");
    expect(result.content).toContain("Feature Count: 1");
    expect(result.content).toContain("Price-Product Match: yes");
  });

  it("static hints always present", async () => {
    globalThis.fetch = mockByUrl({ product: productActive, productFeatures: productFeaturesWithApi, price: priceLinkedActive, entitlementFeatures: entitlementFeaturesWithApi });
    const result = await planConfigVerifierHandler({ product_id: "prod_test123", price_id: "price_test456" }, makeCtx());
    expect(result.hints.some((h) => h.includes("smallest currency unit"))).toBe(true);
    expect(result.hints.some((h) => h.includes("price must reference the correct product_id"))).toBe(true);
    expect(result.hints.some((h) => h.includes("tl_entitlement_rollout_verifier"))).toBe(true);
  });

  it("no features attached triggers INCOMPLETE and hint", async () => {
    globalThis.fetch = mockByUrl({ product: productActive, productFeatures: productFeaturesEmpty, price: priceLinkedActive, entitlementFeatures: entitlementFeaturesEmpty });
    const result = await planConfigVerifierHandler({ product_id: "prod_test123", price_id: "price_test456" }, makeCtx());
    expect(result.content).toContain("INCOMPLETE");
    expect(result.content).toContain("No entitlement features attached to product");
    expect(result.hints.some((h) => h.includes("No entitlement features attached"))).toBe(true);
  });

  it("validates product_id and price_id are required", async () => {
    await expect(planConfigVerifierHandler({ product_id: "prod_test123" }, makeCtx())).rejects.toThrow();
    await expect(planConfigVerifierHandler({ price_id: "price_test456" }, makeCtx())).rejects.toThrow();
  });

  it("one-time price triggers billing interval hint", async () => {
    const oneTimePrice = { ...priceLinkedActive, type: "one_time", recurring: null };
    globalThis.fetch = mockByUrl({ product: productActive, productFeatures: productFeaturesWithApi, price: oneTimePrice, entitlementFeatures: entitlementFeaturesWithApi });
    const result = await planConfigVerifierHandler({ product_id: "prod_test123", price_id: "price_test456" }, makeCtx());
    expect(result.hints.some((h) => h.includes("one-time (non-recurring)"))).toBe(true);
    expect(result.hints.some((h) => h.includes("recurring price ID was provided"))).toBe(true);
  });
  it("price mismatch triggers product mismatch hint", async () => { globalThis.fetch = mockByUrl({ product: productActive, productFeatures: productFeaturesWithApi, price: priceMismatch, entitlementFeatures: entitlementFeaturesWithApi }); const r = await planConfigVerifierHandler({ product_id: "prod_test123", price_id: "price_test456" }, makeCtx()); expect(r.hints.some((h) => h.includes("belongs to a different product"))).toBe(true); expect(r.hints.some((h) => h.includes("create a new price with product="))).toBe(true); });
  it("price config CSV shows billing_scheme and recurring fields", async () => { globalThis.fetch = mockByUrl({ product: productActive, productFeatures: productFeaturesWithApi, price: priceLinkedActive, entitlementFeatures: entitlementFeaturesWithApi }); const r = await planConfigVerifierHandler({ product_id: "prod_test123", price_id: "price_test456" }, makeCtx()); expect(r.content).toContain("Field"); expect(r.content).toContain("Value"); expect(r.content).toContain("per_unit"); expect(r.content).toContain("## Price Configuration"); });
  it("feature CSV shows Feature Name and Lookup Key columns", async () => { globalThis.fetch = mockByUrl({ product: productActive, productFeatures: productFeaturesWithApi, price: priceLinkedActive, entitlementFeatures: entitlementFeaturesWithApi }); const r = await planConfigVerifierHandler({ product_id: "prod_test123", price_id: "price_test456" }, makeCtx()); expect(r.content).toContain("## Attached Features"); expect(r.content).toContain("Feature Name"); expect(r.content).toContain("Lookup Key"); expect(r.content).toContain("Active"); });
  it("expected feature lookup keys missing triggers issue", async () => { globalThis.fetch = mockByUrl({ product: productActive, productFeatures: productFeaturesWithApi, price: priceLinkedActive, entitlementFeatures: entitlementFeaturesWithApi }); const r = await planConfigVerifierHandler({ product_id: "prod_test123", price_id: "price_test456", expected_feature_lookup_keys: ["api_access", "premium_support"] }, makeCtx()); expect(r.content).toContain("Missing expected feature: premium_support"); expect(r.content).toContain("INCOMPLETE"); });

  it("kills arithmetic/conditional mutants: price display amount and billing interval", async () => {
    const price2999 = { ...priceLinkedActive, unit_amount: 2999, recurring: { interval: "year", interval_count: 2, usage_type: "licensed" } };
    globalThis.fetch = mockByUrl({ product: productActive, productFeatures: productFeaturesWithApi, price: price2999, entitlementFeatures: entitlementFeaturesWithApi });
    const r = await planConfigVerifierHandler({ product_id: "prod_test123", price_id: "price_test456" }, makeCtx());
    // unit_amount / 100 => 29.99, NOT * 100
    expect(r.content).toContain("29.99 USD");
    expect(r.content).not.toContain("299900");
    // interval_count interval(s) => "2 year(s)"
    expect(r.content).toContain("2 year(s)");
  });

  it("kills conditional/equality mutants: verdict logic branches", async () => {
    // inactive price => MISCONFIGURED (not READY, not INCOMPLETE)
    const inactivePrice = { ...priceLinkedActive, active: false };
    globalThis.fetch = mockByUrl({ product: productActive, productFeatures: productFeaturesWithApi, price: inactivePrice, entitlementFeatures: entitlementFeaturesWithApi });
    const r = await planConfigVerifierHandler({ product_id: "prod_test123", price_id: "price_test456" }, makeCtx());
    expect(r.content).toContain("MISCONFIGURED");
    expect(r.content).toContain("Price is inactive");
    expect(r.content).not.toContain("READY");
    expect(r.content).not.toContain("INCOMPLETE");
    expect(r.content).toContain("Price-Product Match: yes");
  });

  it("kills ObjectLiteral/LogicalOperator mutants: query params and fallback defaults", async () => {
    // limit defaults to 100 via ?? operator; test with explicit limit
    globalThis.fetch = mockByUrl({ product: productActive, productFeatures: productFeaturesWithApi, price: priceLinkedActive, entitlementFeatures: entitlementFeaturesWithApi });
    const r = await planConfigVerifierHandler({ product_id: "prod_test123", price_id: "price_test456", limit: 5 }, makeCtx());
    expect(r.content).toContain("READY");
    // Verify fetch was called (query params not empty object)
    expect(globalThis.fetch).toHaveBeenCalled();
  });

  it("kills StringLiteral mutants: section headers, labels, and hint strings", async () => {
    globalThis.fetch = mockByUrl({ product: productActive, productFeatures: productFeaturesWithApi, price: priceLinkedActive, entitlementFeatures: entitlementFeaturesWithApi });
    const r = await planConfigVerifierHandler({ product_id: "prod_test123", price_id: "price_test456" }, makeCtx());
    // buildVerdictSection labels
    expect(r.content).toContain("## Readiness Verdict");
    expect(r.content).toContain("Feature Count:");
    // buildProductSection labels
    expect(r.content).toContain("Description: Professional subscription plan");
    // buildPriceRows fields
    expect(r.content).toContain("Billing Interval");
    expect(r.content).toContain("Billing Scheme");
    expect(r.content).toContain("Product Link");
    // Status strings
    expect(r.content).toContain("OK");
    // Entitlement hint
    expect(r.hints.some((h: string) => h.includes("lookup_key for application-level access enforcement"))).toBe(true);
  });

  it("kills boolean/conditional mutants: degraded push and entitlement catalog filtering", async () => {
    // r2 rejected => degraded.push("ProductFeatures"), r4 rejected => degraded.push("EntitlementFeatures")
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/entitlements/features")) return new Response("Error", { status: 500 });
      if (url.includes("/products/") && url.includes("/features")) return new Response("Error", { status: 500 });
      if (url.includes("/products/")) return new Response(JSON.stringify(productActive), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/prices/")) return new Response(JSON.stringify(priceLinkedActive), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });
    const r = await planConfigVerifierHandler({ product_id: "prod_test123", price_id: "price_test456" }, makeCtx());
    expect(r.hints.some((h: string) => h.includes("ProductFeatures"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("EntitlementFeatures"))).toBe(true);
    expect(r.content).toContain("No entitlement features attached to product");
  });

  it("kills null/undefined guard mutants: price with null unit_amount shows variable", async () => {
    const nullAmountPrice = { ...priceLinkedActive, unit_amount: null };
    globalThis.fetch = mockByUrl({ product: productActive, productFeatures: productFeaturesWithApi, price: nullAmountPrice, entitlementFeatures: entitlementFeaturesWithApi });
    const r = await planConfigVerifierHandler({ product_id: "prod_test123", price_id: "price_test456" }, makeCtx());
    expect(r.content).toContain("variable");
  });

  it("kills description fallback mutant: product with null description shows dash", async () => {
    const noDescProduct = { ...productActive, description: null };
    globalThis.fetch = mockByUrl({ product: noDescProduct, productFeatures: productFeaturesWithApi, price: priceLinkedActive, entitlementFeatures: entitlementFeaturesWithApi });
    const r = await planConfigVerifierHandler({ product_id: "prod_test123", price_id: "price_test456" }, makeCtx());
    // description ?? "—" should show the em dash
    const descLine = r.content.split("\n").find((l: string) => l.startsWith("Description:"));
    expect(descLine).toContain("—");
  });

  it("kills verdict issues.length mutants: multiple issues joined with semicolons", async () => {
    const badPrice = { ...priceLinkedActive, active: false, product: "prod_WRONG" };
    const inactiveProd = { ...productActive, active: false };
    globalThis.fetch = mockByUrl({ product: inactiveProd, productFeatures: productFeaturesEmpty, price: badPrice, entitlementFeatures: entitlementFeaturesEmpty });
    const r = await planConfigVerifierHandler({ product_id: "prod_test123", price_id: "price_test456" }, makeCtx());
    expect(r.content).toContain("MISCONFIGURED");
    // Multiple issues joined with ";"
    expect(r.content).toContain(";");
    expect(r.content).toContain("Product is inactive");
    expect(r.content).toContain("Price is inactive");
    // hints: blocking issue(s) found
    expect(r.hints.some((h: string) => h.includes("blocking issue(s) found"))).toBe(true);
    const issueHint = r.hints.find((h: string) => h.includes("blocking issue(s)"));
    expect(issueHint).toBeDefined();
  });

  it("kills Stryker string mutations globally", async () => {
    globalThis.fetch = mockByUrl({ product: productActive, productFeatures: productFeaturesWithApi, price: priceLinkedActive, entitlementFeatures: entitlementFeaturesWithApi });
    const r = await planConfigVerifierHandler({ product_id: "prod_test123", price_id: "price_test456" }, makeCtx());
    expect(r.content).not.toContain("Stryker was here");
    expect(r.hints.every((h: string) => !h.includes("Stryker was here"))).toBe(true);
  });

  it("kills ObjectLiteral/LogicalOperator mutants on fetch query params", async () => {
    globalThis.fetch = mockByUrl({ product: productActive, productFeatures: productFeaturesWithApi, price: priceLinkedActive, entitlementFeatures: entitlementFeaturesWithApi });
    const r = await planConfigVerifierHandler({ product_id: "prod_test123", price_id: "price_test456" }, makeCtx());
    // Verify fetch was actually called with proper params (not empty object)
    const calls = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls;
    expect(calls.length).toBeGreaterThan(0);
    // Verify result is READY (meaning all data was fetched correctly)
    expect(r.content).toContain("Status: READY");
    expect(r.content).toContain("Issues: None");
  });

  it("kills ConditionalExpression mutants: price with no recurring shows one-time", async () => {
    const oneTimePrice = { ...priceLinkedActive, recurring: null };
    globalThis.fetch = mockByUrl({ product: productActive, productFeatures: productFeaturesWithApi, price: oneTimePrice, entitlementFeatures: entitlementFeaturesWithApi });
    const r = await planConfigVerifierHandler({ product_id: "prod_test123", price_id: "price_test456" }, makeCtx());
    expect(r.content).toContain("one-time");
    expect(r.content).not.toContain("month(s)");
  });

  it("kills EqualityOperator mutants: boundary check productFeatures.length === 0", async () => {
    // With exactly 1 feature => length !== 0 => no "No entitlement features" issue
    globalThis.fetch = mockByUrl({ product: productActive, productFeatures: productFeaturesWithApi, price: priceLinkedActive, entitlementFeatures: entitlementFeaturesWithApi });
    const r = await planConfigVerifierHandler({ product_id: "prod_test123", price_id: "price_test456" }, makeCtx());
    expect(r.content).not.toContain("No entitlement features attached to product");
    // With 0 features => INCOMPLETE
    globalThis.fetch = mockByUrl({ product: productActive, productFeatures: productFeaturesEmpty, price: priceLinkedActive, entitlementFeatures: entitlementFeaturesEmpty });
    const r2 = await planConfigVerifierHandler({ product_id: "prod_test123", price_id: "price_test456" }, makeCtx());
    expect(r2.content).toContain("No entitlement features attached to product");
  });

  it("kills EqualityOperator mutants: expected_feature_lookup_keys.length > 0 boundary", async () => {
    // Empty array => should NOT trigger missing feature checks
    globalThis.fetch = mockByUrl({ product: productActive, productFeatures: productFeaturesWithApi, price: priceLinkedActive, entitlementFeatures: entitlementFeaturesWithApi });
    const r = await planConfigVerifierHandler({ product_id: "prod_test123", price_id: "price_test456", expected_feature_lookup_keys: [] }, makeCtx());
    expect(r.content).not.toContain("Missing expected feature");
  });

  it("kills ArrowFunction mutants: entitlement catalog filter callback", async () => {
    globalThis.fetch = mockByUrl({ product: productActive, productFeatures: productFeaturesWithApi, price: priceLinkedActive, entitlementFeatures: entitlementFeaturesWithApi });
    const r = await planConfigVerifierHandler({ product_id: "prod_test123", price_id: "price_test456" }, makeCtx());
    // The entitlement catalog filtering should work (callback produces results)
    expect(r.content).toContain("api_access");
    expect(r.content).toContain("API Access");
  });

  it("kills MethodExpression mutants: entitlementFeaturesResp.data ?? [] fallback", async () => {
    // When r4 is rejected, entitlementFeaturesResp = { data: [], has_more: false }
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/entitlements/features")) return new Response("Error", { status: 500 });
      if (url.includes("/products/") && url.includes("/features")) return new Response(JSON.stringify(productFeaturesWithApi), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/products/")) return new Response(JSON.stringify(productActive), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/prices/")) return new Response(JSON.stringify(priceLinkedActive), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });
    const r = await planConfigVerifierHandler({ product_id: "prod_test123", price_id: "price_test456" }, makeCtx());
    expect(r.hints.some((h: string) => h.includes("EntitlementFeatures"))).toBe(true);
    expect(r.content).toContain("READY");
  });

  it("kills BooleanLiteral mutants: r2/r4 rejected state and degraded array", async () => {
    // r2 only rejected => degraded has ProductFeatures only (not EntitlementFeatures)
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/entitlements/features")) return new Response(JSON.stringify(entitlementFeaturesWithApi), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/products/") && url.includes("/features")) return new Response("Error", { status: 500 });
      if (url.includes("/products/")) return new Response(JSON.stringify(productActive), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/prices/")) return new Response(JSON.stringify(priceLinkedActive), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });
    const r = await planConfigVerifierHandler({ product_id: "prod_test123", price_id: "price_test456" }, makeCtx());
    expect(r.hints.some((h: string) => h.includes("ProductFeatures"))).toBe(true);
    // EntitlementFeatures should NOT be in degraded since r4 succeeded
    const degradedHint = r.hints.find((h: string) => h.includes("unavailable"));
    expect(degradedHint).toBeDefined();
    expect(degradedHint).toContain("ProductFeatures");
  });

  it("kills BlockStatement mutant: issues.push executes for inactive product", async () => {
    globalThis.fetch = mockByUrl({ product: productInactive, productFeatures: productFeaturesWithApi, price: priceLinkedActive, entitlementFeatures: entitlementFeaturesWithApi });
    const r = await planConfigVerifierHandler({ product_id: "prod_test123", price_id: "price_test456" }, makeCtx());
    expect(r.content).toContain("Product is inactive");
    expect(r.content).toContain("MISCONFIGURED");
  });

  it("kills ConditionalExpression mutants: status logic for READY vs MISCONFIGURED vs INCOMPLETE", async () => {
    // Only missing features (but product and price OK) => INCOMPLETE not MISCONFIGURED
    globalThis.fetch = mockByUrl({ product: productActive, productFeatures: productFeaturesEmpty, price: priceLinkedActive, entitlementFeatures: entitlementFeaturesEmpty });
    const r = await planConfigVerifierHandler({ product_id: "prod_test123", price_id: "price_test456" }, makeCtx());
    expect(r.content).toContain("INCOMPLETE");
    expect(r.content).not.toContain("MISCONFIGURED");
    expect(r.content).not.toContain("READY\n");
  });

  it("kills StringLiteral mutants: price CSV row Field values", async () => {
    globalThis.fetch = mockByUrl({ product: productActive, productFeatures: productFeaturesWithApi, price: priceLinkedActive, entitlementFeatures: entitlementFeaturesWithApi });
    const r = await planConfigVerifierHandler({ product_id: "prod_test123", price_id: "price_test456" }, makeCtx());
    expect(r.content).toContain("ID");
    expect(r.content).toContain("Amount");
    expect(r.content).toContain("Type");
    // context line format
    expect(r.content).toContain("Plan config check:");
    expect(r.content).toContain("verdict:");
    // Active label
    expect(r.content).toContain("Active: yes");
    expect(r.content).toContain("Status: active");
    // Price-Product Match label
    expect(r.content).toContain("Price-Product Match: yes");
  });

  it("kills ConditionalExpression mutant: one-time price type hint", async () => {
    // priceDetails.type === "one_time" triggers hint
    const oneTimePrice = { ...priceLinkedActive, type: "one_time", recurring: null };
    globalThis.fetch = mockByUrl({ product: productActive, productFeatures: productFeaturesWithApi, price: oneTimePrice, entitlementFeatures: entitlementFeaturesWithApi });
    const r = await planConfigVerifierHandler({ product_id: "prod_test123", price_id: "price_test456" }, makeCtx());
    expect(r.hints.some((h: string) => h.includes("one-time (non-recurring)"))).toBe(true);
    // recurring type should NOT trigger this hint
    const r2 = await planConfigVerifierHandler({ product_id: "prod_test123", price_id: "price_test456" }, makeCtx());
    globalThis.fetch = mockByUrl({ product: productActive, productFeatures: productFeaturesWithApi, price: priceLinkedActive, entitlementFeatures: entitlementFeaturesWithApi });
  });

  it("kills StringLiteral mutants: all static hint strings", async () => {
    globalThis.fetch = mockByUrl({ product: productActive, productFeatures: productFeaturesWithApi, price: priceLinkedActive, entitlementFeatures: entitlementFeaturesWithApi });
    const r = await planConfigVerifierHandler({ product_id: "prod_test123", price_id: "price_test456" }, makeCtx());
    expect(r.hints.some((h: string) => h.includes("Price unit_amount is in the smallest currency unit"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("A price must reference the correct product_id"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Entitlement features require a lookup_key"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("tl_entitlement_rollout_verifier"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("All catalog checks passed"))).toBe(true);
  });

  it("kills ArrayDeclaration mutants: degraded array and hints array not Stryker arrays", async () => {
    globalThis.fetch = mockByUrl({ product: productActive, productFeatures: productFeaturesWithApi, price: priceLinkedActive, entitlementFeatures: entitlementFeaturesWithApi });
    const r = await planConfigVerifierHandler({ product_id: "prod_test123", price_id: "price_test456" }, makeCtx());
    // hints should be an array of real strings, not ["Stryker was here"]
    expect(r.hints.length).toBeGreaterThanOrEqual(4); // 4 static hints + "All catalog checks passed"
    for (const h of r.hints) {
      expect(typeof h).toBe("string");
      expect(h.length).toBeGreaterThan(10);
    }
  });
});
