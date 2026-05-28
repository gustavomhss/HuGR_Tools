import { describe, it, expect, vi, afterEach } from "vitest";
import { jurisdictionComplianceAssessmentHandler } from "./handler.js";
import { StripeClient } from "../../stripe/client.js";
import type { ToolContext } from "../../server.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext {
  return { stripe: new StripeClient({ apiToken: "sk_test_token_for_unit_tests_only_1234567890" }) };
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}

describe("jurisdictionComplianceAssessmentHandler", () => {
  it("returns full compliance assessment for a registered jurisdiction with customers and rates", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/v1/tax/registrations")) return jsonResponse({ data: [{ id: "taxreg_de001", country: "DE", status: "active", active_from: 1700000000, expires_at: null, created: 1699000000 }], has_more: false });
      if (url.includes("/v1/country_specs/")) return jsonResponse({ id: "DE", default_currency: "eur", supported_bank_account_currencies: { eur: ["sepa_debit"] }, supported_payment_currencies: ["eur"], supported_payment_methods: ["card", "sepa_debit"], supported_transfer_countries: ["DE"], verification_fields: { individual: { minimum: ["individual.first_name", "individual.last_name", "individual.dob"], additional: [] }, company: { minimum: ["company.name", "company.tax_id"], additional: [] } } });
      if (url.includes("/v1/tax_rates")) return jsonResponse({ data: [{ id: "txr_de_vat_std", display_name: "German VAT", percentage: 19.0, inclusive: false, country: "DE", state: null, active: true, description: "Standard German VAT rate", tax_type: "vat" }, { id: "txr_de_vat_red", display_name: "German Reduced VAT", percentage: 7.0, inclusive: false, country: "DE", state: null, active: true, description: "Reduced German VAT rate", tax_type: "vat" }], has_more: false });
      if (url.includes("/v1/customers/search")) return jsonResponse({ data: [{ id: "cus_de001", name: "Acme GmbH", email: "billing@acme.de", address: { country: "DE", city: "Berlin", state: "BE" }, tax_exempt: "none", currency: "eur" }], total_count: 45, has_more: true });
      return jsonResponse({ data: [{ id: "txi_de001", type: "eu_vat", value: "DE123456789", status: "verified", country: "DE", created: 1698000000 }], has_more: false });
    });

    const result = await jurisdictionComplianceAssessmentHandler({ country: "DE", customer_limit: 100 }, makeCtx());
    // Section headers
    expect(result.content).toContain("## Registration Status");
    expect(result.content).toContain("## Country Requirements");
    expect(result.content).toContain("## Configured Tax Rates");
    expect(result.content).toContain("## Customer Exposure");
    expect(result.content).toContain("## VAT IDs on File");
    expect(result.content).toContain("## Readiness Flags");
    // Registration KV
    expect(result.content).toContain("Country: DE");
    expect(result.content).toContain("Registration Status: ACTIVE");
    expect(result.content).toContain("Registrations Found: 1");
    expect(result.content).toContain("Active From:");
    // Country requirements
    expect(result.content).toContain("Default Currency: eur");
    expect(result.content).toContain("card, sepa_debit");
    expect(result.content).toContain("individual.first_name");
    expect(result.content).toContain("company.tax_id");
    // Tax rates CSV headers
    expect(result.content).toContain("Rate Name");
    expect(result.content).toContain("Percentage");
    expect(result.content).toContain("Type");
    expect(result.content).toContain("Inclusive");
    expect(result.content).toContain("Active");
    // Tax rate values — sorted by percentage DESC (19 before 7)
    expect(result.content).toContain("German VAT");
    expect(result.content).toContain("19");
    expect(result.content).toContain("7");
    // Customer exposure
    expect(result.content).toContain("Total Count: 45");
    expect(result.content).toContain("Berlin");
    expect(result.content).toContain("Tax Exempt Count: 0");
    // VAT IDs
    expect(result.content).toContain("DE123456789");
    expect(result.content).toContain("eu_vat");
    expect(result.content).toContain("verified");
    // VAT IDs CSV headers
    expect(result.content).toContain("Value");
    // Readiness flags — ACTIVE with rates, customers, VAT = no flags
    expect(result.content).toContain("(none — jurisdiction appears ready)");
    // Context line
    expect(result.content).toContain("Jurisdiction compliance assessment for DE");
    expect(result.content).toContain("registration=ACTIVE");
    expect(result.content).toContain("45 customers exposed");
    expect(result.content).toContain("2 active tax rates");
    expect(result.content).toContain("0 readiness flags");
    // Static hints
    expect(result.hints.some((h) => h.includes("Registration status values"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Country spec verification_fields"))).toBe(true);
    expect(result.hints.some((h) => h.includes("inclusive=true"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Platform-level tax_ids"))).toBe(true);
  });

  it("raises error when tax registrations API returns 500", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/v1/tax/registrations")) return new Response("Internal Server Error", { status: 500 });
      if (url.includes("/v1/country_specs/")) return jsonResponse({ id: "FR", default_currency: "eur", supported_payment_currencies: ["eur"], supported_payment_methods: ["card"], supported_transfer_countries: ["FR"], verification_fields: { individual: { minimum: [], additional: [] }, company: { minimum: [], additional: [] } } });
      return jsonResponse({ data: [], has_more: false, total_count: 0 });
    });
    await expect(jurisdictionComplianceAssessmentHandler({ country: "FR" }, makeCtx())).rejects.toThrow();
  });

  it("handles jurisdiction with no registrations, no rates, and no customers — all readiness flags", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/v1/country_specs/")) return jsonResponse({ id: "JP", default_currency: "jpy", supported_payment_currencies: ["jpy"], supported_payment_methods: ["card"], supported_transfer_countries: ["JP"], verification_fields: { individual: { minimum: ["individual.first_name"], additional: [] }, company: { minimum: ["company.name"], additional: [] } } });
      return jsonResponse({ data: [], has_more: false, total_count: 0 });
    });

    const result = await jurisdictionComplianceAssessmentHandler({ country: "JP" }, makeCtx());
    expect(result.content).toContain("NOT_REGISTERED");
    expect(result.content).toContain("NO_ACTIVE_REGISTRATION");
    expect(result.content).toContain("NO_TAX_RATES_CONFIGURED");
    expect(result.content).toContain("NO_VAT_ID_ON_FILE");
    expect(result.content).not.toContain("CUSTOMER_EXPOSURE_WITHOUT_REGISTRATION");
    expect(result.content).toContain("(no rates configured for this jurisdiction)");
    expect(result.content).toContain("(no VAT IDs on file for this jurisdiction)");
    // Conditional hints
    expect(result.hints.some((h) => h.includes("No active tax registration found for JP"))).toBe(true);
    expect(result.hints.some((h) => h.includes("No tax rates are configured for JP"))).toBe(true);
    expect(result.hints.some((h) => h.includes("No platform VAT/GST registration ID found for JP"))).toBe(true);
  });

  it("CUSTOMER_EXPOSURE_WITHOUT_REGISTRATION flag when customers exist but no registration", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/v1/tax/registrations")) return jsonResponse({ data: [], has_more: false });
      if (url.includes("/v1/country_specs/")) return jsonResponse({ id: "BR", default_currency: "brl", supported_payment_currencies: ["brl"], supported_payment_methods: ["card"], supported_transfer_countries: ["BR"], verification_fields: { individual: { minimum: [], additional: [] }, company: { minimum: [], additional: [] } } });
      if (url.includes("/v1/customers/search")) return jsonResponse({ data: [{ id: "cus_br001", name: "BR Corp", email: "a@b.com", address: { country: "BR", city: "Sao Paulo" }, tax_exempt: "none", currency: "brl" }], total_count: 10, has_more: false });
      return jsonResponse({ data: [], has_more: false });
    });

    const result = await jurisdictionComplianceAssessmentHandler({ country: "BR" }, makeCtx());
    expect(result.content).toContain("CUSTOMER_EXPOSURE_WITHOUT_REGISTRATION");
    expect(result.hints.some((h) => h.includes("10 customers already have billing addresses in BR"))).toBe(true);
    expect(result.hints.some((h) => h.includes("compliance gap"))).toBe(true);
  });

  it("degrades gracefully when customer search API returns 500", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/v1/customers/search")) return new Response("Internal Server Error", { status: 500 });
      if (url.includes("/v1/tax/registrations")) return jsonResponse({ data: [{ id: "taxreg_au001", country: "AU", status: "active", active_from: 1680000000, expires_at: null, created: 1679000000 }], has_more: false });
      if (url.includes("/v1/country_specs/")) return jsonResponse({ id: "AU", default_currency: "aud", supported_payment_currencies: ["aud"], supported_payment_methods: ["card", "au_becs_debit"], supported_transfer_countries: ["AU"], verification_fields: { individual: { minimum: [], additional: [] }, company: { minimum: [], additional: [] } } });
      if (url.includes("/v1/tax_rates")) return jsonResponse({ data: [{ id: "txr_au_gst", display_name: "Australian GST", percentage: 10.0, inclusive: false, country: "AU", state: null, active: true, description: "Australian GST", tax_type: "gst" }], has_more: false });
      return jsonResponse({ data: [{ id: "txi_au001", type: "au_abn", value: "12345678901", status: "verified", country: "AU", created: 1678000000 }], has_more: false });
    });

    const result = await jurisdictionComplianceAssessmentHandler({ country: "AU", customer_limit: 100 }, makeCtx());
    expect(result.content).toContain("ACTIVE");
    expect(result.content).toContain("Total Count: unavailable");
    expect(result.content).toContain("Australian GST");
    expect(result.content).toContain("12345678901");
    expect(result.content).toContain("gst");
    expect(result.hints.some((h) => h.includes("Partial data"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Customers"))).toBe(true);
    expect(result.hints.some((h) => h.includes("unavailable"))).toBe(true);
  });

  it("SCHEDULED registration status when only scheduled registrations exist", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/v1/tax/registrations")) return jsonResponse({ data: [{ id: "taxreg_ca001", country: "CA", status: "scheduled", active_from: 1800000000, expires_at: null, created: 1700000000 }], has_more: false });
      if (url.includes("/v1/country_specs/")) return jsonResponse({ id: "CA", default_currency: "cad", supported_payment_currencies: ["cad"], supported_payment_methods: ["card"], supported_transfer_countries: ["CA"], verification_fields: { individual: { minimum: [], additional: [] }, company: { minimum: [], additional: [] } } });
      return jsonResponse({ data: [], has_more: false, total_count: 0 });
    });

    const result = await jurisdictionComplianceAssessmentHandler({ country: "CA" }, makeCtx());
    expect(result.content).toContain("Registration Status: SCHEDULED");
    expect(result.content).toContain("NO_ACTIVE_REGISTRATION");
  });

  it("validates country is required", async () => {
    await expect(jurisdictionComplianceAssessmentHandler({}, makeCtx())).rejects.toThrow();
  });

  it("country is uppercased for filtering", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/v1/tax/registrations")) return jsonResponse({ data: [{ id: "taxreg_gb001", country: "GB", status: "active", active_from: 1700000000, expires_at: null, created: 1699000000 }], has_more: false });
      if (url.includes("/v1/country_specs/GB")) return jsonResponse({ id: "GB", default_currency: "gbp", supported_payment_currencies: ["gbp"], supported_payment_methods: ["card"], supported_transfer_countries: ["GB"], verification_fields: { individual: { minimum: [], additional: [] }, company: { minimum: [], additional: [] } } });
      return jsonResponse({ data: [], has_more: false, total_count: 0 });
    });

    const result = await jurisdictionComplianceAssessmentHandler({ country: "gb" }, makeCtx());
    expect(result.content).toContain("Country: GB");
    expect(result.content).toContain("Registration Status: ACTIVE");
  });

  it("tax exempt customers counted correctly in exposure", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/v1/tax/registrations")) return jsonResponse({ data: [], has_more: false });
      if (url.includes("/v1/country_specs/")) return jsonResponse({ id: "US", default_currency: "usd", supported_payment_currencies: ["usd"], supported_payment_methods: ["card"], supported_transfer_countries: ["US"], verification_fields: { individual: { minimum: [], additional: [] }, company: { minimum: [], additional: [] } } });
      if (url.includes("/v1/customers/search")) return jsonResponse({ data: [
        { id: "cus_1", name: "A", email: "a@b.com", address: { country: "US", city: "NYC" }, tax_exempt: "exempt", currency: "usd" },
        { id: "cus_2", name: "B", email: "b@b.com", address: { country: "US", city: "LA" }, tax_exempt: "none", currency: "usd" },
        { id: "cus_3", name: "C", email: "c@b.com", address: { country: "US", city: "NYC" }, tax_exempt: "exempt", currency: "usd" },
      ], total_count: 3, has_more: false });
      return jsonResponse({ data: [], has_more: false });
    });
    const result = await jurisdictionComplianceAssessmentHandler({ country: "US" }, makeCtx());
    expect(result.content).toContain("Tax Exempt Count: 2");
    expect(result.content).toContain("NYC");
    expect(result.content).toContain("LA");
  });
  it("readiness flags section shows flag labels", async () => { globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => { const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url; if (url.includes("/v1/country_specs/")) return jsonResponse({ id: "JP", default_currency: "jpy", supported_payment_currencies: ["jpy"], supported_payment_methods: ["card"], supported_transfer_countries: ["JP"], verification_fields: { individual: { minimum: ["individual.first_name"], additional: [] }, company: { minimum: ["company.name"], additional: [] } } }); return jsonResponse({ data: [], has_more: false, total_count: 0 }); }); const r = await jurisdictionComplianceAssessmentHandler({ country: "JP" }, makeCtx()); expect(r.content).toContain("## Readiness Flags"); expect(r.content).toContain("NO_ACTIVE_REGISTRATION"); expect(r.content).toContain("NO_TAX_RATES_CONFIGURED"); expect(r.content).toContain("NO_VAT_ID_ON_FILE"); });
  it("registration section shows Active From and Expires At fields", async () => { globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => { const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url; if (url.includes("/v1/tax/registrations")) return jsonResponse({ data: [{ id: "taxreg_de001", country: "DE", status: "active", active_from: 1700000000, expires_at: null, created: 1699000000 }], has_more: false }); if (url.includes("/v1/country_specs/")) return jsonResponse({ id: "DE", default_currency: "eur", supported_bank_account_currencies: { eur: ["sepa_debit"] }, supported_payment_currencies: ["eur"], supported_payment_methods: ["card"], supported_transfer_countries: ["DE"], verification_fields: { individual: { minimum: [], additional: [] }, company: { minimum: [], additional: [] } } }); return jsonResponse({ data: [], has_more: false, total_count: 0 }); }); const r = await jurisdictionComplianceAssessmentHandler({ country: "DE" }, makeCtx()); expect(r.content).toContain("Active From:"); expect(r.content).toContain("Registrations Found: 1"); });
  it("static hints about inclusive tax", async () => { globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => { const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url; if (url.includes("/v1/country_specs/")) return jsonResponse({ id: "JP", default_currency: "jpy", supported_payment_currencies: ["jpy"], supported_payment_methods: ["card"], supported_transfer_countries: ["JP"], verification_fields: { individual: { minimum: [], additional: [] }, company: { minimum: [], additional: [] } } }); return jsonResponse({ data: [], has_more: false, total_count: 0 }); }); const r = await jurisdictionComplianceAssessmentHandler({ country: "JP" }, makeCtx()); expect(r.hints.some((h) => h.includes("inclusive=true"))).toBe(true); expect(r.hints.some((h) => h.includes("Country spec verification_fields"))).toBe(true); });

  it("kills tax rate sort mutant: rates sorted by percentage DESC", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/v1/tax/registrations")) return jsonResponse({ data: [{ id: "taxreg_de001", country: "DE", status: "active", active_from: 1700000000, expires_at: null, created: 1699000000 }], has_more: false });
      if (url.includes("/v1/country_specs/")) return jsonResponse({ id: "DE", default_currency: "eur", supported_payment_currencies: ["eur"], supported_payment_methods: ["card"], supported_transfer_countries: ["DE"], verification_fields: { individual: { minimum: [], additional: [] }, company: { minimum: [], additional: [] } } });
      if (url.includes("/v1/tax_rates")) return jsonResponse({ data: [
        { id: "txr_low", display_name: "Low Rate", percentage: 5.0, inclusive: false, country: "DE", state: null, active: true, description: "Low", tax_type: "vat" },
        { id: "txr_high", display_name: "High Rate", percentage: 25.0, inclusive: false, country: "DE", state: null, active: true, description: "High", tax_type: "vat" },
      ], has_more: false });
      return jsonResponse({ data: [], has_more: false, total_count: 0 });
    });
    const r = await jurisdictionComplianceAssessmentHandler({ country: "DE" }, makeCtx());
    // High Rate (25%) should appear before Low Rate (5%) — sorted DESC
    const highIdx = r.content.indexOf("High Rate");
    const lowIdx = r.content.indexOf("Low Rate");
    expect(highIdx).toBeGreaterThan(-1);
    expect(lowIdx).toBeGreaterThan(-1);
    expect(highIdx).toBeLessThan(lowIdx);
  });

  it("kills timestamp*1000 mutant: active_from rendered as ISO date", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/v1/tax/registrations")) return jsonResponse({ data: [{ id: "taxreg_001", country: "US", status: "active", active_from: 1700000000, expires_at: null, created: 1699000000 }], has_more: false });
      if (url.includes("/v1/country_specs/")) return jsonResponse({ id: "US", default_currency: "usd", supported_payment_currencies: ["usd"], supported_payment_methods: ["card"], supported_transfer_countries: ["US"], verification_fields: { individual: { minimum: [], additional: [] }, company: { minimum: [], additional: [] } } });
      return jsonResponse({ data: [], has_more: false, total_count: 0 });
    });
    const r = await jurisdictionComplianceAssessmentHandler({ country: "US" }, makeCtx());
    const expectedDate = new Date(1700000000 * 1000).toISOString().split("T")[0];
    expect(r.content).toContain(expectedDate!);
  });

  it("kills customer_limit ?? 100 default mutant", async () => {
    const calls: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      calls.push(url);
      if (url.includes("/v1/country_specs/")) return jsonResponse({ id: "US", default_currency: "usd", supported_payment_currencies: ["usd"], supported_payment_methods: ["card"], supported_transfer_countries: ["US"], verification_fields: { individual: { minimum: [], additional: [] }, company: { minimum: [], additional: [] } } });
      return jsonResponse({ data: [], has_more: false, total_count: 0 });
    });
    await jurisdictionComplianceAssessmentHandler({ country: "US" }, makeCtx());
    const customerCall = calls.find(u => u.includes("customers/search"));
    expect(customerCall).toContain("limit=100");
  });

  it("kills verification_fields optional chaining mutant: individual and company minimum shown", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/v1/country_specs/")) return jsonResponse({ id: "US", default_currency: "usd", supported_payment_currencies: ["usd"], supported_payment_methods: ["card"], supported_transfer_countries: ["US"], verification_fields: { individual: { minimum: ["individual.first_name", "individual.last_name"], additional: [] }, company: { minimum: ["company.name", "company.tax_id"], additional: [] } } });
      return jsonResponse({ data: [], has_more: false, total_count: 0 });
    });
    const r = await jurisdictionComplianceAssessmentHandler({ country: "US" }, makeCtx());
    expect(r.content).toContain("individual.first_name");
    expect(r.content).toContain("individual.last_name");
    expect(r.content).toContain("company.name");
    expect(r.content).toContain("company.tax_id");
  });

  it("kills supported_payment_currencies ?? [] join mutant", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/v1/country_specs/")) return jsonResponse({ id: "US", default_currency: "usd", supported_payment_currencies: ["usd", "eur"], supported_payment_methods: ["card", "us_bank_account"], supported_transfer_countries: ["US"], verification_fields: { individual: { minimum: [], additional: [] }, company: { minimum: [], additional: [] } } });
      return jsonResponse({ data: [], has_more: false, total_count: 0 });
    });
    const r = await jurisdictionComplianceAssessmentHandler({ country: "US" }, makeCtx());
    expect(r.content).toContain("usd, eur");
    expect(r.content).toContain("card, us_bank_account");
  });

  it("kills Stryker was here mutant across all string literals", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/v1/tax/registrations")) return jsonResponse({ data: [{ id: "taxreg_de001", country: "DE", status: "active", active_from: 1700000000, expires_at: null, created: 1699000000 }], has_more: false });
      if (url.includes("/v1/country_specs/")) return jsonResponse({ id: "DE", default_currency: "eur", supported_payment_currencies: ["eur"], supported_payment_methods: ["card"], supported_transfer_countries: ["DE"], verification_fields: { individual: { minimum: [], additional: [] }, company: { minimum: [], additional: [] } } });
      return jsonResponse({ data: [], has_more: false, total_count: 0 });
    });
    const r = await jurisdictionComplianceAssessmentHandler({ country: "DE" }, makeCtx());
    expect(r.content).not.toContain("Stryker was here");
    for (const h of r.hints) expect(h).not.toContain("Stryker was here");
    expect(r.hints.every(h => !h.includes("Stryker"))).toBe(true);
  });

  it("kills ArrayDeclaration mutant: empty arrays not replaced with Stryker", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/v1/country_specs/")) return jsonResponse({ id: "US", default_currency: "usd", supported_payment_currencies: ["usd"], supported_payment_methods: ["card"], supported_transfer_countries: ["US"], verification_fields: { individual: { minimum: [], additional: [] }, company: { minimum: [], additional: [] } } });
      return jsonResponse({ data: [], has_more: false, total_count: 0 });
    });
    const r = await jurisdictionComplianceAssessmentHandler({ country: "US" }, makeCtx());
    expect(r.content).not.toContain("Stryker was here");
  });

  it("kills registration filter by country mutant: only same-country registrations matched", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/v1/tax/registrations")) return jsonResponse({ data: [
        { id: "taxreg_fr001", country: "FR", status: "active", active_from: 1700000000, expires_at: null, created: 1699000000 },
        { id: "taxreg_de001", country: "DE", status: "active", active_from: 1700000000, expires_at: null, created: 1699000000 },
      ], has_more: false });
      if (url.includes("/v1/country_specs/")) return jsonResponse({ id: "DE", default_currency: "eur", supported_payment_currencies: ["eur"], supported_payment_methods: ["card"], supported_transfer_countries: ["DE"], verification_fields: { individual: { minimum: [], additional: [] }, company: { minimum: [], additional: [] } } });
      return jsonResponse({ data: [], has_more: false, total_count: 0 });
    });
    const r = await jurisdictionComplianceAssessmentHandler({ country: "DE" }, makeCtx());
    expect(r.content).toContain("Registration Status: ACTIVE");
    expect(r.content).toContain("Registrations Found: 1");
  });
});
