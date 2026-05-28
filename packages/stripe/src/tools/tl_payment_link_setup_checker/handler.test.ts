import { describe, it, expect, vi, afterEach } from "vitest";
import { paymentLinkSetupCheckerHandler } from "./handler.js";
import { StripeClient } from "../../stripe/client.js";
import type { ToolContext } from "../../server.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext {
  return { stripe: new StripeClient({ apiToken: "sk_test_token_for_unit_tests_only_1234567890" }) };
}

function mockMultiUrl(responses: { shippingRates: unknown; paymentLinks: unknown; targetLink: unknown; targetLinkId: string }) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes(`/v1/payment_links/${responses.targetLinkId}`)) {
      if (responses.targetLink && typeof responses.targetLink === "object" && "__error" in responses.targetLink) {
        const err = responses.targetLink as { __error: number; message: string };
        return new Response(JSON.stringify({ error: { message: err.message } }), { status: err.__error, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(responses.targetLink), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (url.includes("/v1/payment_links")) return new Response(JSON.stringify(responses.paymentLinks), { status: 200, headers: { "Content-Type": "application/json" } });
    if (url.includes("/v1/shipping_rates")) {
      if (responses.shippingRates && typeof responses.shippingRates === "object" && "__error" in responses.shippingRates) {
        const err = responses.shippingRates as { __error: number };
        return new Response("Internal Server Error", { status: err.__error });
      }
      return new Response(JSON.stringify(responses.shippingRates), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return new Response("Not Found", { status: 404 });
  });
}

const shippingRateData = { data: [{ id: "shr_standard123", display_name: "Standard Shipping", active: true, type: "fixed_amount", fixed_amount: { amount: 500, currency: "usd" }, tax_behavior: "exclusive" }], has_more: false };
const targetLinkHappy = { id: "plink_launch789", active: true, url: "https://buy.stripe.com/launch789", shipping_options: [{ shipping_rate: "shr_standard123" }], shipping_address_collection: null, metadata: { campaign: "summer_promo" }, payment_method_types: null, after_completion: { type: "hosted_confirmation" } };
const paymentLinksHappyData = { data: [{ id: "plink_launch789", active: true, url: "https://buy.stripe.com/launch789", metadata: {} }], has_more: false };

describe("paymentLinkSetupCheckerHandler", () => {
  it("validates payment link with active shipping rates and no duplicates", async () => {
    globalThis.fetch = mockMultiUrl({ shippingRates: shippingRateData, paymentLinks: paymentLinksHappyData, targetLink: targetLinkHappy, targetLinkId: "plink_launch789" });
    const result = await paymentLinkSetupCheckerHandler({ payment_link_id: "plink_launch789", active_only: true, links_limit: 20 }, makeCtx());
    // Section headers
    expect(result.content).toContain("## Payment Link Status");
    expect(result.content).toContain("## Shipping Rate Validation");
    expect(result.content).toContain("## Available Shipping Rates Catalog");
    expect(result.content).toContain("## Duplicate Active Links");
    expect(result.content).toContain("## Launch Readiness Summary");
    // Link status KV
    expect(result.content).toContain("ID: plink_launch789");
    expect(result.content).toContain("Active: true");
    expect(result.content).toContain("URL: https://buy.stripe.com/launch789");
    expect(result.content).toContain("After Completion: hosted_confirmation");
    expect(result.content).toContain("Payment Methods: default");
    expect(result.content).toContain("Shipping Options Count: 1");
    // Shipping validation CSV headers
    expect(result.content).toContain("Rate ID");
    expect(result.content).toContain("Display Name");
    expect(result.content).toContain("Amount");
    expect(result.content).toContain("Currency");
    expect(result.content).toContain("Active");
    expect(result.content).toContain("In Catalog");
    // Shipping validation data
    expect(result.content).toContain("shr_standard123");
    expect(result.content).toContain("Standard Shipping");
    expect(result.content).toContain("5.00");
    expect(result.content).toContain("USD");
    // Catalog CSV headers
    expect(result.content).toContain("Tax Behavior");
    expect(result.content).toContain("exclusive");
    // Duplicate section
    expect(result.content).toContain("No other active payment links found");
    // Readiness summary
    expect(result.content).toContain("Overall Ready: true");
    expect(result.content).toContain("Link Active: true");
    expect(result.content).toContain("Shipping Rates OK: true");
    expect(result.content).toContain("Duplicate Count: 0");
    expect(result.content).toContain("Shipping Rates on Link: 1");
    expect(result.content).toContain("Catalog Rates Available: 1");
    // Context line
    expect(result.content).toContain("Validating payment link plink_launch789");
    expect(result.content).toContain("1 shipping rates in catalog");
    expect(result.content).toContain("1 configured on link");
    expect(result.content).toContain("0 duplicate active link(s) detected");
    // Static hints
    expect(result.hints.some((h) => h.includes("shr_xxx prefix"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Payment link URL format"))).toBe(true);
    expect(result.hints.some((h) => h.includes("paginate via starting_after"))).toBe(true);
  });

  it("raises error when target payment link does not exist", async () => {
    globalThis.fetch = mockMultiUrl({ shippingRates: shippingRateData, paymentLinks: { data: [], has_more: false }, targetLink: { __error: 404, message: "No such payment_link" }, targetLinkId: "plink_notfound" });
    await expect(paymentLinkSetupCheckerHandler({ payment_link_id: "plink_notfound", active_only: true, links_limit: 20 }, makeCtx())).rejects.toThrow();
  });

  it("degrades gracefully when ShippingRate LIST fails with 500", async () => {
    const linksWithDuplicate = { data: [{ id: "plink_launch789", active: true, url: "https://buy.stripe.com/launch789", metadata: {} }, { id: "plink_duplicate001", active: true, url: "https://buy.stripe.com/duplicate001", metadata: {} }], has_more: false };
    globalThis.fetch = mockMultiUrl({ shippingRates: { __error: 500 }, paymentLinks: linksWithDuplicate, targetLink: { ...targetLinkHappy, metadata: {} }, targetLinkId: "plink_launch789" });
    const result = await paymentLinkSetupCheckerHandler({ payment_link_id: "plink_launch789", active_only: true, links_limit: 20 }, makeCtx());
    expect(result.content).toContain("plink_duplicate001");
    expect(result.content).toContain("Overall Ready: false");
    expect(result.content).toContain("UNKNOWN");
    expect(result.content).toContain("Duplicate Count: 1");
    expect(result.hints.some((h) => h.includes("ShippingRate"))).toBe(true);
    expect(result.hints.some((h) => h.includes("unavailable"))).toBe(true);
  });

  it("handles payment link with no shipping options configured", async () => {
    const targetLinkNoShipping = { ...targetLinkHappy, shipping_options: [], metadata: {} };
    globalThis.fetch = mockMultiUrl({ shippingRates: shippingRateData, paymentLinks: paymentLinksHappyData, targetLink: targetLinkNoShipping, targetLinkId: "plink_launch789" });
    const result = await paymentLinkSetupCheckerHandler({ payment_link_id: "plink_launch789", active_only: true, links_limit: 20 }, makeCtx());
    expect(result.content).toContain("No shipping rates configured on this link");
    expect(result.content).toContain("Overall Ready: true");
    expect(result.content).toContain("Shipping Rates on Link: 0");
    expect(result.hints.some((h) => h.includes("No shipping rates are configured"))).toBe(true);
    expect(result.hints.some((h) => h.includes("add shipping options if physical goods"))).toBe(true);
  });

  it("inactive link triggers activation hint and overall ready false", async () => {
    const inactiveLink = { ...targetLinkHappy, active: false };
    globalThis.fetch = mockMultiUrl({ shippingRates: shippingRateData, paymentLinks: paymentLinksHappyData, targetLink: inactiveLink, targetLinkId: "plink_launch789" });
    const result = await paymentLinkSetupCheckerHandler({ payment_link_id: "plink_launch789", active_only: true, links_limit: 20 }, makeCtx());
    expect(result.content).toContain("Overall Ready: false");
    expect(result.content).toContain("Link Active: false");
    expect(result.hints.some((h) => h.includes("currently inactive"))).toBe(true);
    expect(result.hints.some((h) => h.includes("activate it in Stripe Dashboard"))).toBe(true);
  });

  it("validates payment_link_id is required", async () => {
    await expect(paymentLinkSetupCheckerHandler({}, makeCtx())).rejects.toThrow();
  });

  it("duplicate links trigger hint about duplicate count", async () => {
    const linksWithDuplicate = { data: [{ id: "plink_launch789", active: true, url: "u1", metadata: {} }, { id: "plink_dup001", active: true, url: "u2", metadata: {} }], has_more: false };
    globalThis.fetch = mockMultiUrl({ shippingRates: shippingRateData, paymentLinks: linksWithDuplicate, targetLink: targetLinkHappy, targetLinkId: "plink_launch789" });
    const result = await paymentLinkSetupCheckerHandler({ payment_link_id: "plink_launch789", active_only: true, links_limit: 20 }, makeCtx());
    expect(result.content).toContain("Duplicate Count: 1");
    expect(result.content).toContain("plink_dup001");
    // Duplicate links CSV headers
    expect(result.content).toContain("Link ID");
    expect(result.content).toContain("URL");
    expect(result.hints.some((h) => h.includes("1 other active payment link"))).toBe(true);
    expect(result.hints.some((h) => h.includes("unintended duplicates"))).toBe(true);
  });

  it("shipping rate not in catalog shows false for foundInCatalog", async () => {
    const targetWithMissing = { ...targetLinkHappy, shipping_options: [{ shipping_rate: "shr_missing999" }] };
    globalThis.fetch = mockMultiUrl({ shippingRates: shippingRateData, paymentLinks: paymentLinksHappyData, targetLink: targetWithMissing, targetLinkId: "plink_launch789" });
    const result = await paymentLinkSetupCheckerHandler({ payment_link_id: "plink_launch789", active_only: true, links_limit: 20 }, makeCtx());
    expect(result.content).toContain("shr_missing999");
    expect(result.content).toContain("UNKNOWN");
    expect(result.content).toContain("Overall Ready: false");
    expect(result.content).toContain("Shipping Rates OK: false");
    expect(result.hints.some((h) => h.includes("inactive or missing from the active catalog"))).toBe(true);
  });

  // ─── Mutation-killing assertions ─────────────────────────────────

  it("kills Stryker mutations: no Stryker content", async () => {
    globalThis.fetch = mockMultiUrl({ shippingRates: shippingRateData, paymentLinks: paymentLinksHappyData, targetLink: targetLinkHappy, targetLinkId: "plink_launch789" });
    const r = await paymentLinkSetupCheckerHandler({ payment_link_id: "plink_launch789" }, makeCtx());
    expect(r.content).not.toContain("Stryker was here");
  });

  it("kills ArithmeticOperator: shipping amount / 100 displays correctly", async () => {
    globalThis.fetch = mockMultiUrl({ shippingRates: shippingRateData, paymentLinks: paymentLinksHappyData, targetLink: targetLinkHappy, targetLinkId: "plink_launch789" });
    const r = await paymentLinkSetupCheckerHandler({ payment_link_id: "plink_launch789" }, makeCtx());
    expect(r.content).toContain("5.00");
    expect(r.content).not.toContain("50000");
  });

  it("kills BooleanLiteral: active_only defaults to true", async () => {
    const fetchSpy = mockMultiUrl({ shippingRates: shippingRateData, paymentLinks: paymentLinksHappyData, targetLink: targetLinkHappy, targetLinkId: "plink_launch789" });
    globalThis.fetch = fetchSpy;
    await paymentLinkSetupCheckerHandler({ payment_link_id: "plink_launch789" }, makeCtx());
    const srCall = fetchSpy.mock.calls.find((c: unknown[]) => String(c[0]).includes("/v1/shipping_rates"));
    expect(String(srCall![0])).toContain("active=true");
  });

  it("kills LogicalOperator: links_limit defaults to 20", async () => {
    const fetchSpy = mockMultiUrl({ shippingRates: shippingRateData, paymentLinks: paymentLinksHappyData, targetLink: targetLinkHappy, targetLinkId: "plink_launch789" });
    globalThis.fetch = fetchSpy;
    await paymentLinkSetupCheckerHandler({ payment_link_id: "plink_launch789" }, makeCtx());
    const plCall = fetchSpy.mock.calls.find((c: unknown[]) => String(c[0]).includes("/v1/payment_links") && !String(c[0]).includes("plink_launch789"));
    expect(String(plCall![0])).toContain("limit=20");
  });

  it("kills ConditionalExpression: overall_ready=true requires all conditions", async () => {
    globalThis.fetch = mockMultiUrl({ shippingRates: shippingRateData, paymentLinks: paymentLinksHappyData, targetLink: targetLinkHappy, targetLinkId: "plink_launch789" });
    const r = await paymentLinkSetupCheckerHandler({ payment_link_id: "plink_launch789" }, makeCtx());
    expect(r.content).toContain("Overall Ready: true");
    expect(r.content).toContain("Link Active: true");
    expect(r.content).toContain("Shipping Rates OK: true");
    expect(r.content).toContain("Duplicate Count: 0");
  });

  it("kills OptionalChaining: after_completion type extracted correctly", async () => {
    globalThis.fetch = mockMultiUrl({ shippingRates: shippingRateData, paymentLinks: paymentLinksHappyData, targetLink: targetLinkHappy, targetLinkId: "plink_launch789" });
    const r = await paymentLinkSetupCheckerHandler({ payment_link_id: "plink_launch789" }, makeCtx());
    expect(r.content).toContain("After Completion: hosted_confirmation");
  });

  it("duplicate candidates exclude target link and sort by id", async () => {
    const linksMulti = { data: [
      { id: "plink_launch789", active: true, url: "u0", metadata: {} },
      { id: "plink_zzz", active: true, url: "u1", metadata: {} },
      { id: "plink_aaa", active: true, url: "u2", metadata: {} },
      { id: "plink_inactive", active: false, url: "u3", metadata: {} },
    ], has_more: false };
    globalThis.fetch = mockMultiUrl({ shippingRates: shippingRateData, paymentLinks: linksMulti, targetLink: targetLinkHappy, targetLinkId: "plink_launch789" });
    const result = await paymentLinkSetupCheckerHandler({ payment_link_id: "plink_launch789", active_only: true, links_limit: 20 }, makeCtx());
    expect(result.content).toContain("Duplicate Count: 2");
    // plink_aaa should come before plink_zzz (sorted by localeCompare)
    const aaaIdx = result.content.indexOf("plink_aaa");
    const zzzIdx = result.content.indexOf("plink_zzz");
    expect(aaaIdx).toBeLessThan(zzzIdx);
    // Inactive link should NOT appear
    expect(result.content).not.toContain("plink_inactive");
  });

  it("shipping rate amount converted from cents to dollars", async () => {
    globalThis.fetch = mockMultiUrl({ shippingRates: shippingRateData, paymentLinks: paymentLinksHappyData, targetLink: targetLinkHappy, targetLinkId: "plink_launch789" });
    const result = await paymentLinkSetupCheckerHandler({ payment_link_id: "plink_launch789", active_only: true, links_limit: 20 }, makeCtx());
    // 500 cents = 5.00
    expect(result.content).toContain("5.00");
    expect(result.content).toContain("USD");
  });

  it("metadata extracted from target payment link", async () => {
    globalThis.fetch = mockMultiUrl({ shippingRates: shippingRateData, paymentLinks: paymentLinksHappyData, targetLink: targetLinkHappy, targetLinkId: "plink_launch789" });
    const result = await paymentLinkSetupCheckerHandler({ payment_link_id: "plink_launch789", active_only: true, links_limit: 20 }, makeCtx());
    expect(result.content).toContain("plink_launch789");
    expect(result.content).toContain("hosted_confirmation");
  });

  it("payment_method_types shown as default when null", async () => {
    globalThis.fetch = mockMultiUrl({ shippingRates: shippingRateData, paymentLinks: paymentLinksHappyData, targetLink: targetLinkHappy, targetLinkId: "plink_launch789" });
    const result = await paymentLinkSetupCheckerHandler({ payment_link_id: "plink_launch789", active_only: true, links_limit: 20 }, makeCtx());
    expect(result.content).toContain("Payment Methods: default");
  });

  it("payment_method_types shown as comma-separated when populated", async () => {
    const linkWithMethods = { ...targetLinkHappy, payment_method_types: ["card", "sepa_debit"] };
    globalThis.fetch = mockMultiUrl({ shippingRates: shippingRateData, paymentLinks: paymentLinksHappyData, targetLink: linkWithMethods, targetLinkId: "plink_launch789" });
    const result = await paymentLinkSetupCheckerHandler({ payment_link_id: "plink_launch789", active_only: true, links_limit: 20 }, makeCtx());
    expect(result.content).toContain("Payment Methods: card, sepa_debit");
  });

  it("shipping rate with zero amount from fixed_amount null", async () => {
    const shippingRateNoFixed = { data: [{ id: "shr_free", display_name: "Free Shipping", active: true, type: "fixed_amount", fixed_amount: null, tax_behavior: "inclusive" }], has_more: false };
    const targetWithFree = { ...targetLinkHappy, shipping_options: [{ shipping_rate: "shr_free" }] };
    globalThis.fetch = mockMultiUrl({ shippingRates: shippingRateNoFixed, paymentLinks: paymentLinksHappyData, targetLink: targetWithFree, targetLinkId: "plink_launch789" });
    const result = await paymentLinkSetupCheckerHandler({ payment_link_id: "plink_launch789", active_only: true, links_limit: 20 }, makeCtx());
    expect(result.content).toContain("shr_free");
    expect(result.content).toContain("Free Shipping");
    expect(result.content).toContain("0.00");
  });

  it("after_completion type defaults to unknown when null", async () => {
    const linkNoAfter = { ...targetLinkHappy, after_completion: null };
    globalThis.fetch = mockMultiUrl({ shippingRates: shippingRateData, paymentLinks: paymentLinksHappyData, targetLink: linkNoAfter, targetLinkId: "plink_launch789" });
    const result = await paymentLinkSetupCheckerHandler({ payment_link_id: "plink_launch789", active_only: true, links_limit: 20 }, makeCtx());
    expect(result.content).toContain("After Completion: unknown");
  });

  it("shipping rates on link = 0 triggers no-shipping hint", async () => {
    const targetNoShipping = { ...targetLinkHappy, shipping_options: [] };
    globalThis.fetch = mockMultiUrl({ shippingRates: shippingRateData, paymentLinks: paymentLinksHappyData, targetLink: targetNoShipping, targetLinkId: "plink_launch789" });
    const result = await paymentLinkSetupCheckerHandler({ payment_link_id: "plink_launch789", active_only: true, links_limit: 20 }, makeCtx());
    expect(result.content).toContain("Shipping Rates on Link: 0");
    expect(result.hints.some((h) => h.includes("No shipping rates are configured"))).toBe(true);
  });

  it("overall_ready is false when duplicates exist", async () => {
    const linksWithDuplicate = { data: [{ id: "plink_launch789", active: true, url: "u1", metadata: {} }, { id: "plink_other", active: true, url: "u2", metadata: {} }], has_more: false };
    globalThis.fetch = mockMultiUrl({ shippingRates: shippingRateData, paymentLinks: linksWithDuplicate, targetLink: targetLinkHappy, targetLinkId: "plink_launch789" });
    const result = await paymentLinkSetupCheckerHandler({ payment_link_id: "plink_launch789", active_only: true, links_limit: 20 }, makeCtx());
    expect(result.content).toContain("Overall Ready: false");
    expect(result.content).toContain("Duplicate Count: 1");
  });
});
