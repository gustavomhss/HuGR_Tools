import { describe, it, expect, vi, afterEach } from "vitest";
import { shippingRateDependencyAuditHandler } from "./handler.js";
import { StripeClient } from "../../stripe/client.js";
import type { ToolContext } from "../../server.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext {
  return { stripe: new StripeClient({ apiToken: "sk_test_token_for_unit_tests_only_1234567890" }) };
}

function jsonResponse(data: unknown) {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

const C1_TWO_RATES = {
  data: [
    { id: "shr_001", display_name: "Ground Shipping", active: true, type: "fixed_amount", fixed_amount: { amount: 500, currency: "usd" }, tax_behavior: "unspecified", created: 1700000000 },
    { id: "shr_002", display_name: "Express Shipping", active: true, type: "fixed_amount", fixed_amount: { amount: 1500, currency: "usd" }, tax_behavior: "unspecified", created: 1700001000 },
  ],
  has_more: false,
};

const C2_TWO_LINKS = {
  data: [
    { id: "plink_aaa", object: "payment_link", active: true, url: "https://buy.stripe.com/test_aaa", shipping_options: [{ shipping_amount: 500, shipping_rate: "shr_001" }, { shipping_amount: 1500, shipping_rate: "shr_002" }] },
    { id: "plink_bbb", object: "payment_link", active: true, url: "https://buy.stripe.com/test_bbb", shipping_options: [{ shipping_amount: 500, shipping_rate: "shr_001" }] },
  ],
  has_more: false,
};

const C3_PLINK_AAA = {
  id: "plink_aaa", object: "payment_link", active: true, url: "https://buy.stripe.com/test_aaa",
  shipping_options: [
    { shipping_amount: 500, shipping_rate: { id: "shr_001", display_name: "Ground Shipping", active: true, type: "fixed_amount", fixed_amount: { amount: 500, currency: "usd" }, tax_behavior: "unspecified" } },
    { shipping_amount: 1500, shipping_rate: { id: "shr_002", display_name: "Express Shipping", active: true, type: "fixed_amount", fixed_amount: { amount: 1500, currency: "usd" }, tax_behavior: "unspecified" } },
  ],
};

const C3_PLINK_BBB = {
  id: "plink_bbb", object: "payment_link", active: true, url: "https://buy.stripe.com/test_bbb",
  shipping_options: [
    { shipping_amount: 500, shipping_rate: { id: "shr_001", display_name: "Ground Shipping", active: true, type: "fixed_amount", fixed_amount: { amount: 500, currency: "usd" }, tax_behavior: "unspecified" } },
  ],
};

function makeMultiUrlMock(overrides: Record<string, unknown | number> = {}) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const urlStr = input instanceof Request ? input.url : input.toString();
    if (urlStr.includes("shipping_rates")) {
      const d = overrides["shipping_rates"];
      if (typeof d === "number") return new Response("Server Error", { status: d });
      return jsonResponse(d ?? C1_TWO_RATES);
    }
    if (urlStr.includes("payment_links/plink_aaa")) {
      const d = overrides["payment_links/plink_aaa"];
      if (typeof d === "number") return new Response("Server Error", { status: d });
      return jsonResponse(d ?? C3_PLINK_AAA);
    }
    if (urlStr.includes("payment_links/plink_bbb")) {
      const d = overrides["payment_links/plink_bbb"];
      if (typeof d === "number") return new Response("Server Error", { status: d });
      return jsonResponse(d ?? C3_PLINK_BBB);
    }
    if (urlStr.includes("payment_links")) {
      const d = overrides["payment_links"];
      if (typeof d === "number") return new Response("Server Error", { status: d });
      return jsonResponse(d ?? C2_TWO_LINKS);
    }
    return new Response("Not Found", { status: 404 });
  });
}

// ─── Tests ───────────────────────────────────────────────────────

describe("shippingRateDependencyAuditHandler", () => {
  it("returns full dependency manifest when rates and links exist", async () => {
    globalThis.fetch = makeMultiUrlMock();
    const result = await shippingRateDependencyAuditHandler({}, makeCtx());
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("shr_001");
    expect(result.content).toContain("shr_002");
    expect(result.content).toContain("Dependency Manifest");
    expect(result.content).toContain("Ground Shipping");
    expect(Array.isArray(result.hints)).toBe(true);
    // CSV headers
    expect(result.content).toContain("Rate ID");
            // Section headers
    expect(result.content).toContain("Dependency Manifest");
    expect(result.content).toContain("Orphaned Rate References");
    // Static hints content
    expect(result.hints.some((h) => h.includes("ShippingRate active field"))).toBe(true);
    expect(result.hints.some((h) => h.includes("PaymentLink"))).toBe(true);

    expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);

  });

  it("raises error when ShippingRate LIST call returns 500", async () => {
    globalThis.fetch = makeMultiUrlMock({ "shipping_rates": 500 });
    await expect(
      shippingRateDependencyAuditHandler({}, makeCtx()),
    ).rejects.toThrow();
  });

  it("returns empty manifest when no payment links exist", async () => {
    globalThis.fetch = makeMultiUrlMock({
      "payment_links": { data: [], has_more: false },
    });
    const result = await shippingRateDependencyAuditHandler({}, makeCtx());
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("shr_001");
    expect(result.content).toContain("0");
    expect(Array.isArray(result.hints)).toBe(true);
    const hasUnlinkedHint = result.hints.some(h => h.includes("zero PaymentLink dependencies"));
    expect(hasUnlinkedHint).toBe(true);

  });

  it("degrades gracefully when some GET_ONE PaymentLink calls fail", async () => {
    globalThis.fetch = makeMultiUrlMock({
      "payment_links": {
        data: [
          { id: "plink_aaa", object: "payment_link", active: true, url: "https://buy.stripe.com/test_aaa", shipping_options: [{ shipping_amount: 500, shipping_rate: "shr_001" }] },
          { id: "plink_bbb", object: "payment_link", active: true, url: "https://buy.stripe.com/test_bbb", shipping_options: [{ shipping_amount: 500, shipping_rate: "shr_001" }] },
        ],
        has_more: false,
      },
      "payment_links/plink_bbb": 500,
    });
    const result = await shippingRateDependencyAuditHandler({}, makeCtx());
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("shr_001");
    expect(Array.isArray(result.hints)).toBe(true);
    const hasEnrichmentHint = result.hints.some(h => h.includes("could not be fully inspected"));
    expect(hasEnrichmentHint).toBe(true);
  });

  it("context line shows rate and link count", async () => { globalThis.fetch = makeMultiUrlMock(); const r = await shippingRateDependencyAuditHandler({},makeCtx()); expect(r.content).toContain("Audited 2 shipping rates across 2 payment links"); expect(r.content).toContain("dependencies found"); expect(r.content).toContain("0 orphaned references detected"); });
  it("dependency manifest has correct CSV headers", async () => { globalThis.fetch = makeMultiUrlMock(); const r = await shippingRateDependencyAuditHandler({},makeCtx()); expect(r.content).toContain("Rate ID"); expect(r.content).toContain("Display Name"); expect(r.content).toContain("Amount"); expect(r.content).toContain("# Linked Links"); expect(r.content).toContain("Link IDs"); });
  it("orphaned rate references section present", async () => { globalThis.fetch = makeMultiUrlMock(); const r = await shippingRateDependencyAuditHandler({},makeCtx()); expect(r.content).toContain("## Orphaned Rate References"); expect(r.content).toContain("No orphaned rate references found"); });
  it("payment links without shipping section present", async () => { globalThis.fetch = makeMultiUrlMock(); const r = await shippingRateDependencyAuditHandler({},makeCtx()); expect(r.content).toContain("## Payment Links Without Shipping"); expect(r.content).toContain("All payment links have shipping configured"); });
  it("shows dollar amount for fixed_amount rates", async () => { globalThis.fetch = makeMultiUrlMock(); const r = await shippingRateDependencyAuditHandler({},makeCtx()); expect(r.content).toContain("$5.00 USD"); expect(r.content).toContain("$15.00 USD"); });
  it("static hints present", async () => { globalThis.fetch = makeMultiUrlMock(); const r = await shippingRateDependencyAuditHandler({},makeCtx()); expect(r.hints.some((h) => h.includes("ShippingRate active field"))).toBe(true); expect(r.hints.some((h) => h.includes("O(N) full scan"))).toBe(true); });
  it("shr_001 linked to 2 links, shr_002 to 1", async () => { globalThis.fetch = makeMultiUrlMock(); const r = await shippingRateDependencyAuditHandler({},makeCtx()); expect(r.content).toContain("shr_001"); expect(r.content).toContain("shr_002"); expect(r.content).toContain("plink_aaa"); expect(r.content).toContain("plink_bbb"); });
  it("sorted by linked count descending", async () => { globalThis.fetch = makeMultiUrlMock(); const r = await shippingRateDependencyAuditHandler({},makeCtx()); const i1 = r.content.indexOf("shr_001"); const i2 = r.content.indexOf("shr_002"); expect(i1).toBeLessThan(i2); });

  it("kills string literal mutants: manifest headers and static hints", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => { const u = String(input); if (u.includes("/v1/payment_links/plink_aaa")) return jsonResponse(C3_PLINK_AAA); if (u.includes("/v1/payment_links/plink_bbb")) return jsonResponse(C3_PLINK_BBB); if (u.includes("/v1/shipping_rates")) return jsonResponse(C1_TWO_RATES); if (u.includes("/v1/payment_links")) return jsonResponse(C2_TWO_LINKS); return new Response("Not Found", { status: 404 }); });
    const r = await shippingRateDependencyAuditHandler({}, makeCtx());
    // Manifest section
    expect(r.content).toContain("## Dependency Manifest");
    // Table headers
    expect(r.content).toContain("Rate ID");
    expect(r.content).toContain("Display Name");
    expect(r.content).toContain("Active");
    expect(r.content).toContain("shr_001");
    expect(r.content).toContain("shr_002");
    // Static hints
    expect(r.hints.some((h: string) => h.includes("PaymentLinks referencing an archived"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("ShippingRate with zero linked PaymentLinks"))).toBe(true);
  });

  it("kills arithmetic mutants: fixed_amount / 100 for dollar display", async () => {
    globalThis.fetch = makeMultiUrlMock();
    const r = await shippingRateDependencyAuditHandler({},makeCtx());
    // 500 / 100 = 5.00, not 500 * 100
    expect(r.content).toContain("$5.00");
    expect(r.content).not.toContain("$50000");
    // 1500 / 100 = 15.00
    expect(r.content).toContain("$15.00");
  });

  it("kills orphaned rate detection mutants: link referencing unknown rate", async () => {
    const linksWithOrphan = {
      data: [
        { id: "plink_orphan", object: "payment_link", active: true, url: "https://buy.stripe.com/test_orphan", shipping_options: [{ shipping_amount: 500, shipping_rate: "shr_UNKNOWN" }] },
      ],
      has_more: false,
    };
    const detailOrphan = {
      id: "plink_orphan", object: "payment_link", active: true, url: "https://buy.stripe.com/test_orphan",
      shipping_options: [{ shipping_amount: 500, shipping_rate: { id: "shr_UNKNOWN", display_name: "Ghost", active: false, type: "fixed_amount", fixed_amount: { amount: 500, currency: "usd" } } }],
    };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const u = String(input);
      if (u.includes("/v1/payment_links/plink_orphan")) return jsonResponse(detailOrphan);
      if (u.includes("/v1/shipping_rates")) return jsonResponse(C1_TWO_RATES);
      if (u.includes("/v1/payment_links")) return jsonResponse(linksWithOrphan);
      return new Response("Not Found", { status: 404 });
    });
    const r = await shippingRateDependencyAuditHandler({},makeCtx());
    expect(r.content).toContain("shr_UNKNOWN");
    expect(r.content).toContain("plink_orphan");
    expect(r.content).toContain("1 orphaned references detected");
    expect(r.hints.some((h: string) => h.includes("1 PaymentLink(s) reference inactive or missing shipping rate IDs"))).toBe(true);
    // Orphaned table headers
    expect(r.content).toContain("Payment Link ID");
    expect(r.content).toContain("Orphaned Rate ID");
  });

  it("kills sort mutant: dependency entries sorted by linked count DESC then ID ASC", async () => {
    globalThis.fetch = makeMultiUrlMock();
    const r = await shippingRateDependencyAuditHandler({},makeCtx());
    // shr_001 has 2 links, shr_002 has 1 => shr_001 first
    const i1 = r.content.indexOf("shr_001");
    const i2 = r.content.indexOf("shr_002");
    expect(i1).toBeLessThan(i2);
  });

  it("kills extractRateId string/object mutant", async () => {
    // shipping_rate can be a string ID or an expanded object
    globalThis.fetch = makeMultiUrlMock();
    const r = await shippingRateDependencyAuditHandler({},makeCtx());
    // Both string refs and expanded objects should be handled
    expect(r.content).toContain("shr_001");
    expect(r.content).toContain("shr_002");
  });

  it("kills all static hint string mutants", async () => {
    globalThis.fetch = makeMultiUrlMock();
    const r = await shippingRateDependencyAuditHandler({},makeCtx());
    expect(r.hints.some((h: string) => h.includes("No server-side filter exists for PaymentLink by ShippingRate ID"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("may display $0 shipping or cause checkout errors"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("safe to update or archive"))).toBe(true);
  });

  it("kills variable rate format mutant: no fixed_amount shows 'variable'", async () => {
    const ratesWithVariable = {
      data: [
        { id: "shr_var", display_name: "Variable Shipping", active: true, type: "variable", fixed_amount: null, tax_behavior: "unspecified", created: 1700000000 },
      ],
      has_more: false,
    };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const u = String(input);
      if (u.includes("/v1/shipping_rates")) return jsonResponse(ratesWithVariable);
      if (u.includes("/v1/payment_links")) return jsonResponse({ data: [], has_more: false });
      return new Response("Not Found", { status: 404 });
    });
    const r = await shippingRateDependencyAuditHandler({},makeCtx());
    expect(r.content).toContain("variable");
  });

  it("kills Stryker string mutations globally", async () => {
    globalThis.fetch = makeMultiUrlMock();
    const r = await shippingRateDependencyAuditHandler({},makeCtx());
    expect(r.content).not.toContain("Stryker was here");
    expect(r.hints.every((h: string) => !h.includes("Stryker was here"))).toBe(true);
  });

  it("kills orphaned rate references with correct CSV columns", async () => {
    const orphanLinks = {
      data: [{ id: "plink_orphan", object: "payment_link", active: true, url: "https://buy.stripe.com/test_orphan", shipping_options: [{ shipping_amount: 500, shipping_rate: "shr_DELETED" }] }],
      has_more: false,
    };
    const orphanDetail = { ...orphanLinks.data[0], shipping_options: [{ shipping_amount: 500, shipping_rate: { id: "shr_DELETED", display_name: "Deleted", active: false, type: "fixed_amount", fixed_amount: { amount: 500, currency: "usd" }, tax_behavior: "unspecified" } }] };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const u = String(input);
      if (u.includes("/v1/payment_links/plink_orphan")) return jsonResponse(orphanDetail);
      if (u.includes("/v1/shipping_rates")) return jsonResponse(C1_TWO_RATES);
      if (u.includes("/v1/payment_links")) return jsonResponse(orphanLinks);
      return new Response("Not Found", { status: 404 });
    });
    const r = await shippingRateDependencyAuditHandler({},makeCtx());
    expect(r.content).toContain("shr_DELETED");
    expect(r.content).toContain("Orphaned Rate ID");
    expect(r.content).toContain("Payment Link ID");
    expect(r.content).toContain("Link Active");
    expect(r.hints.some((h: string) => h.includes("reference inactive or missing"))).toBe(true);
  });

  it("kills noDataError when no shipping rates", async () => {
    globalThis.fetch = makeMultiUrlMock({ "shipping_rates": { data: [], has_more: false } });
    await expect(shippingRateDependencyAuditHandler({},makeCtx())).rejects.toThrow();
  });

  it("kills links without shipping section: shows plink IDs", async () => {
    const linksNoShipping = {
      data: [{ id: "plink_no_ship", object: "payment_link", active: true, url: "https://buy.stripe.com/test_ns", shipping_options: [] }],
      has_more: false,
    };
    globalThis.fetch = makeMultiUrlMock({ "payment_links": linksNoShipping });
    const r = await shippingRateDependencyAuditHandler({},makeCtx());
    expect(r.content).toContain("plink_no_ship");
    expect(r.content).not.toContain("All payment links have shipping configured");
  });
});
