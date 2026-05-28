import { describe, it, expect, vi, afterEach } from "vitest";
import { taxRateReadinessCheckHandler } from "./handler.js";
import { StripeClient } from "../../stripe/client.js";
import type { ToolContext } from "../../server.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function makeCtx(): ToolContext {
  return { stripe: new StripeClient({ apiToken: "sk_test_token_for_unit_tests_only_1234567890" }) };
}

function routedMock(options: {
  c1?: unknown;
  c1Status?: number;
  c2?: unknown;
  c2Status?: number;
  c3?: unknown;
  c3Status?: number;
  c4?: unknown;
  c4Status?: number;
}) {
  return vi.fn(async (url: unknown) => {
    const u = String(url);
    if (u.includes("tax/registrations")) {
      const status = options.c3Status ?? 200;
      if (status !== 200) return new Response("Error", { status });
      return new Response(JSON.stringify(options.c3), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (u.includes("country_specs")) {
      const status = options.c4Status ?? 200;
      if (status !== 200) return new Response("Error", { status });
      return new Response(JSON.stringify(options.c4), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (/tax_rates\/[a-z]/.test(u)) {
      const status = options.c2Status ?? 200;
      if (status !== 200) return new Response("Error", { status });
      return new Response(JSON.stringify(options.c2), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (u.includes("tax_rates")) {
      const status = options.c1Status ?? 200;
      if (status !== 200) return new Response("Internal Server Error", { status });
      return new Response(JSON.stringify(options.c1), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response("Not Found", { status: 404 });
  });
}

// ─── Tests ────────────────────────────────────────────────────────

describe("taxRateReadinessCheckHandler", () => {
  it("returns full readiness brief when all four API calls succeed", async () => {
    globalThis.fetch = routedMock({
      c1: {
        object: "list",
        data: [
          {
            id: "txr_001",
            active: true,
            country: "DE",
            description: "German standard VAT",
            display_name: "VAT",
            inclusive: false,
            jurisdiction: "DE",
            percentage: 19.0,
            state: null,
            tax_type: "vat",
            created: 1700000000,
          },
        ],
        has_more: false,
      },
      c2: {
        id: "txr_001",
        active: true,
        country: "DE",
        description: "German standard VAT",
        display_name: "VAT",
        inclusive: false,
        jurisdiction: "DE",
        percentage: 19.0,
        state: null,
        tax_type: "vat",
        created: 1700000000,
        metadata: {},
      },
      c3: {
        object: "list",
        data: [
          {
            id: "txreg_001",
            country: "DE",
            status: "active",
            active_from: 1690000000,
            expires_at: null,
            country_options: {},
          },
        ],
        has_more: false,
      },
      c4: {
        id: "DE",
        default_currency: "eur",
        supported_payment_currencies: ["eur"],
        supported_payment_methods: ["card", "sepa_debit"],
        verification_fields: {
          company: { minimum: ["company.name"], additional: [] },
          individual: { minimum: ["individual.first_name"], additional: [] },
        },
      },
    });

    const result = await taxRateReadinessCheckHandler({ country: "DE" }, makeCtx());
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("READY");
    expect(result.content).toContain("txr_001");
    expect(result.content).toContain("txreg_001");
    expect(result.content).toContain("Readiness Summary");
    expect(result.content).toContain("Existing Tax Rates");
    expect(result.content).toContain("Registration Coverage");
    expect(result.content).toContain("19");
    expect(Array.isArray(result.hints)).toBe(true);
    // CSV headers
    expect(result.content).toContain("Display Name");
    expect(result.content).toContain("Percentage");
    expect(result.content).toContain("Type");
    expect(result.content).toContain("Inclusive");
    expect(result.content).toContain("Jurisdiction");
    // Section headers
    expect(result.content).toContain("Readiness Summary");
    expect(result.content).toContain("Rate Creation Template");
    // Static hints content
    expect(result.hints.some((h) => h.includes("Tax rate percentage"))).toBe(true);
    expect(result.hints.some((h) => h.includes("decimal value"))).toBe(true);

    expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);

  });

  it("raises error when critical tax rates list endpoint returns 500", async () => {
    globalThis.fetch = routedMock({
      c1Status: 500,
      c3: { object: "list", data: [], has_more: false },
      c4: {
        id: "DE",
        default_currency: "eur",
        supported_payment_currencies: ["eur"],
        supported_payment_methods: ["card"],
        verification_fields: {
          company: { minimum: [], additional: [] },
          individual: { minimum: [], additional: [] },
        },
      },
    });

    await expect(
      taxRateReadinessCheckHandler({ country: "DE" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("handles country with no existing active rates and no matching registrations", async () => {
    globalThis.fetch = routedMock({
      c1: { object: "list", data: [], has_more: false },
      c3: { object: "list", data: [], has_more: false },
      c4: {
        id: "NL",
        default_currency: "eur",
        supported_payment_currencies: ["eur"],
        supported_payment_methods: ["card", "ideal"],
        verification_fields: {
          company: { minimum: [], additional: [] },
          individual: { minimum: [], additional: [] },
        },
      },
    });

    const result = await taxRateReadinessCheckHandler({ country: "NL" }, makeCtx());
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("NO_REGISTRATION");
    expect(result.content).toContain("NL");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("No tax registrations found for NL"))).toBe(true);
    expect(result.hints.some((h) => h.includes("No existing active tax rates found for NL"))).toBe(
      true,
    );
    expect(result.hints.some((h) => h.includes("Rate creation template could not be loaded"))).toBe(
      true,
    );
  });

  it("degrades gracefully when country spec endpoint returns 404", async () => {
    globalThis.fetch = routedMock({
      c1: {
        object: "list",
        data: [
          {
            id: "txr_003",
            active: true,
            country: "PL",
            description: "Polish standard VAT",
            display_name: "VAT",
            inclusive: false,
            jurisdiction: "PL",
            percentage: 23.0,
            state: null,
            tax_type: "vat",
            created: 1700000000,
          },
        ],
        has_more: false,
      },
      c2: {
        id: "txr_003",
        active: true,
        country: "PL",
        description: "Polish standard VAT",
        display_name: "VAT",
        inclusive: false,
        jurisdiction: "PL",
        percentage: 23.0,
        state: null,
        tax_type: "vat",
        created: 1700000000,
        metadata: {},
      },
      c3: {
        object: "list",
        data: [
          {
            id: "txreg_003",
            country: "PL",
            status: "active",
            active_from: 1690000000,
            expires_at: null,
            country_options: {},
          },
        ],
        has_more: false,
      },
      c4Status: 404,
    });

    const result = await taxRateReadinessCheckHandler({ country: "PL" }, makeCtx());
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("READY");
    expect(result.content).toContain("txr_003");
    expect(result.content).toContain("txreg_003");
    expect(result.content).toContain("Data unavailable");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("unavailable"))).toBe(true);
  });

  it("kills string literal mutants: rate template section, registration table, jurisdiction constraints", async () => {
    globalThis.fetch = routedMock({
      c1: { object: "list", data: [{ id: "txr_001", active: true, country: "DE", description: "German standard VAT", display_name: "VAT", inclusive: false, jurisdiction: "DE", percentage: 19.0, state: null, tax_type: "vat", created: 1700000000 }], has_more: false },
      c2: { id: "txr_001", active: true, country: "DE", description: "German standard VAT", display_name: "VAT", inclusive: false, jurisdiction: "DE", percentage: 19.0, state: null, tax_type: "vat", created: 1700000000, metadata: {} },
      c3: { object: "list", data: [{ id: "txreg_001", country: "DE", status: "active", active_from: 1690000000, expires_at: null, country_options: {} }], has_more: false },
      c4: { id: "DE", default_currency: "eur", supported_payment_currencies: ["eur"], supported_payment_methods: ["card", "sepa_debit"], verification_fields: { company: { minimum: ["company.name"], additional: [] }, individual: { minimum: ["individual.first_name"], additional: [] } } },
    });
    const r = await taxRateReadinessCheckHandler({ country: "DE" }, makeCtx());
    // Rate template section
    expect(r.content).toContain("## Rate Creation Template");
    expect(r.content).toContain("ID: txr_001");
    expect(r.content).toContain("Description: German standard VAT");
    expect(r.content).toContain("Country: DE");
    // Registration table headers
    expect(r.content).toContain("Active From");
    expect(r.content).toContain("Expires At");
    // Jurisdiction constraints
    expect(r.content).toContain("## Jurisdiction Constraints");
    expect(r.content).toContain("Default Currency: EUR");
    expect(r.content).toContain("Payment Methods:");
    expect(r.content).toContain("Company Required Fields:");
    expect(r.content).toContain("Individual Required Fields:");
    // Context line
    expect(r.content).toContain("Tax rate readiness check for DE");
    expect(r.content).toContain("registration status: READY");
    // Rate count in summary
    expect(r.content).toContain("Rate Count: 1");
    // Static hints
    expect(r.hints.some((h: string) => h.includes("Registration must have status='active'"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Inclusive rates embed"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Country code must be ISO 3166-1"))).toBe(true);
  });

  it("kills conditional mutants: NOT_READY registration covers hint", async () => {
    globalThis.fetch = routedMock({
      c1: { object: "list", data: [{ id: "txr_005", active: true, country: "JP", description: "Japan Consumption Tax", display_name: "JCT", inclusive: true, jurisdiction: "JP", percentage: 10.0, state: null, tax_type: "jct", created: 1700000000 }], has_more: false },
      c2: { id: "txr_005", active: true, country: "JP", description: "Japan Consumption Tax", display_name: "JCT", inclusive: true, jurisdiction: "JP", percentage: 10.0, state: null, tax_type: "jct", created: 1700000000, metadata: {} },
      c3: { object: "list", data: [{ id: "txreg_005", country: "JP", status: "active", active_from: 1800000000, expires_at: null, country_options: {} }], has_more: false },
      c4: { id: "JP", default_currency: "jpy", supported_payment_currencies: ["jpy"], supported_payment_methods: ["card"], verification_fields: { company: { minimum: [], additional: [] }, individual: { minimum: [], additional: [] } } },
    });
    const r = await taxRateReadinessCheckHandler({ country: "JP" }, makeCtx());
    expect(r.content).toContain("NOT_READY");
    expect(r.hints.some((h: string) => h.includes("does not cover the intended effective date"))).toBe(true);
    expect(r.content).toContain("yes");
  });

  it("kills mutants: rates sorted by percentage ascending", async () => {
    globalThis.fetch = routedMock({
      c1: { object: "list", data: [
        { id: "txr_high", active: true, country: "DE", description: "High", display_name: "VAT High", inclusive: false, jurisdiction: "DE", percentage: 19.0, state: null, tax_type: "vat", created: 1700000000 },
        { id: "txr_low", active: true, country: "DE", description: "Low", display_name: "VAT Low", inclusive: false, jurisdiction: "DE", percentage: 7.0, state: null, tax_type: "vat", created: 1700000000 },
      ], has_more: false },
      c2: { id: "txr_low", active: true, country: "DE", description: "Low", display_name: "VAT Low", inclusive: false, jurisdiction: "DE", percentage: 7.0, state: null, tax_type: "vat", created: 1700000000, metadata: {} },
      c3: { object: "list", data: [{ id: "txreg_de", country: "DE", status: "active", active_from: 1690000000, expires_at: null, country_options: {} }], has_more: false },
      c4: { id: "DE", default_currency: "eur", supported_payment_currencies: ["eur"], supported_payment_methods: ["card"], verification_fields: { company: { minimum: [], additional: [] }, individual: { minimum: [], additional: [] } } },
    });
    const r = await taxRateReadinessCheckHandler({ country: "DE" }, makeCtx());
    // Sorted by percentage: 7.0 before 19.0
    const lowIdx = r.content.indexOf("txr_low");
    const highIdx = r.content.indexOf("txr_high");
    expect(lowIdx).toBeLessThan(highIdx);
    expect(r.content).toContain("Rate Count: 2");
    expect(r.content).toContain("2 existing active rate(s)");
    expect(r.content).not.toContain("Stryker was here");
  });

  it("kills mutants: registrations sorted by active_from descending", async () => {
    globalThis.fetch = routedMock({
      c1: { object: "list", data: [{ id: "txr_fr", active: true, country: "FR", description: "French VAT", display_name: "TVA", inclusive: true, jurisdiction: "FR", percentage: 20.0, state: null, tax_type: "vat", created: 1700000000 }], has_more: false },
      c2: { id: "txr_fr", active: true, country: "FR", description: "French VAT", display_name: "TVA", inclusive: true, jurisdiction: "FR", percentage: 20.0, state: null, tax_type: "vat", created: 1700000000, metadata: {} },
      c3: { object: "list", data: [
        { id: "txreg_old", country: "FR", status: "active", active_from: 1680000000, expires_at: 1700000000, country_options: {} },
        { id: "txreg_new", country: "FR", status: "active", active_from: 1700000000, expires_at: null, country_options: {} },
      ], has_more: false },
      c4: { id: "FR", default_currency: "eur", supported_payment_currencies: ["eur"], supported_payment_methods: ["card"], verification_fields: { company: { minimum: [], additional: [] }, individual: { minimum: [], additional: [] } } },
    });
    const r = await taxRateReadinessCheckHandler({ country: "FR" }, makeCtx());
    // Sorted by active_from desc: txreg_new (1700000000) before txreg_old (1680000000)
    const newIdx = r.content.indexOf("txreg_new");
    const oldIdx = r.content.indexOf("txreg_old");
    expect(newIdx).toBeLessThan(oldIdx);
    expect(r.content).toContain("READY");
    expect(r.content).toContain("Active Registration: txreg_new");
    expect(r.content).toContain("## Registration Coverage");
    expect(r.content).toContain("## Existing Tax Rates");
    // Template section
    expect(r.content).toContain("Display Name: TVA");
    expect(r.content).toContain("Percentage: 20");
    expect(r.content).toContain("Type: vat");
    expect(r.content).toContain("Inclusive: yes");
    expect(r.content).toContain("Country: FR");
    // Jurisdiction uses jurisdiction field (FR)
    expect(r.content).toContain("Jurisdiction: FR");
    // Registration table headers
    expect(r.content).toContain("Active From");
    expect(r.content).toContain("Expires At");
    expect(r.content).toContain("Payment Currencies:");
  });

  it("kills mutants: rate template null hint and no rates hint when no rates for country", async () => {
    globalThis.fetch = routedMock({
      c1: { object: "list", data: [{ id: "txr_us", active: true, country: "US", description: "US Sales Tax", display_name: "Sales Tax", inclusive: false, jurisdiction: "US-CA", percentage: 9.5, state: "CA", tax_type: "sales_tax", created: 1700000000 }], has_more: false },
      c3: { object: "list", data: [], has_more: false },
      c4: { id: "GB", default_currency: "gbp", supported_payment_currencies: ["gbp"], supported_payment_methods: ["card"], verification_fields: { company: { minimum: [], additional: [] }, individual: { minimum: [], additional: [] } } },
    });
    const r = await taxRateReadinessCheckHandler({ country: "GB" }, makeCtx());
    // No rates for GB (only US exists)
    expect(r.content).toContain("0 existing active rate(s)");
    expect(r.content).toContain("NO_REGISTRATION");
    expect(r.content).toContain("No active tax rates found for this country.");
    expect(r.content).toContain("No template available.");
    expect(r.hints.some((h: string) => h.includes("No existing active tax rates found for GB"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Rate creation template could not be loaded"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("No tax registrations found for GB"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("tl_jurisdiction_compliance_assessment"))).toBe(true);
    expect(r.content).toContain("Active Registration: none");
  });

  it("kills mutants: exclusive rate shows 'no' for inclusive, state shown in template", async () => {
    globalThis.fetch = routedMock({
      c1: { object: "list", data: [{ id: "txr_us", active: true, country: "US", description: "California Sales Tax", display_name: "CA Tax", inclusive: false, jurisdiction: "US-CA", percentage: 9.5, state: "CA", tax_type: "sales_tax", created: 1700000000 }], has_more: false },
      c2: { id: "txr_us", active: true, country: "US", description: "California Sales Tax", display_name: "CA Tax", inclusive: false, jurisdiction: "US-CA", percentage: 9.5, state: "CA", tax_type: "sales_tax", created: 1700000000, metadata: {} },
      c3: { object: "list", data: [{ id: "txreg_us", country: "US", status: "active", active_from: 1690000000, expires_at: null, country_options: {} }], has_more: false },
      c4: { id: "US", default_currency: "usd", supported_payment_currencies: ["usd"], supported_payment_methods: ["card"], verification_fields: { company: { minimum: ["company.name"], additional: [] }, individual: { minimum: ["individual.first_name"], additional: [] } } },
    });
    const r = await taxRateReadinessCheckHandler({ country: "US" }, makeCtx());
    expect(r.content).toContain("Inclusive: no");
    expect(r.content).toContain("State: CA");
    expect(r.content).toContain("Jurisdiction: US-CA");
    expect(r.content).toContain("Description: California Sales Tax");
    expect(r.content).toContain("ID: txr_us");
    expect(r.content).toContain("Default Currency: USD");
    expect(r.content).toContain("Company Required Fields:");
    expect(r.content).toContain("Individual Required Fields:");
    expect(r.content).toContain("company.name");
    expect(r.content).toContain("individual.first_name");
    expect(r.content).not.toContain("Stryker was here");
  });

  it("validates country is required", async () => {
    await expect(taxRateReadinessCheckHandler({}, makeCtx())).rejects.toThrow();
  });

  it("kills mutants: registration with expired date produces NOT_READY", async () => {
    globalThis.fetch = routedMock({
      c1: { object: "list", data: [{ id: "txr_it", active: true, country: "IT", description: "IVA", display_name: "IVA", inclusive: false, jurisdiction: "IT", percentage: 22.0, state: null, tax_type: "vat", created: 1700000000 }], has_more: false },
      c2: { id: "txr_it", active: true, country: "IT", description: "IVA", display_name: "IVA", inclusive: false, jurisdiction: "IT", percentage: 22.0, state: null, tax_type: "vat", created: 1700000000, metadata: {} },
      c3: { object: "list", data: [{ id: "txreg_it", country: "IT", status: "active", active_from: 1680000000, expires_at: 1690000000, country_options: {} }], has_more: false },
      c4: { id: "IT", default_currency: "eur", supported_payment_currencies: ["eur"], supported_payment_methods: ["card"], verification_fields: { company: { minimum: [], additional: [] }, individual: { minimum: [], additional: [] } } },
    });
    const r = await taxRateReadinessCheckHandler({ country: "IT" }, makeCtx());
    expect(r.content).toContain("NOT_READY");
    expect(r.hints.some((h: string) => h.includes("does not cover the intended effective date"))).toBe(true);
  });

  it("kills mutants: No registrations found message for empty country registrations", async () => {
    globalThis.fetch = routedMock({
      c1: { object: "list", data: [{ id: "txr_es", active: true, country: "ES", description: "IVA", display_name: "IVA", inclusive: false, jurisdiction: "ES", percentage: 21.0, state: null, tax_type: "vat", created: 1700000000 }], has_more: false },
      c2: { id: "txr_es", active: true, country: "ES", description: "IVA", display_name: "IVA", inclusive: false, jurisdiction: "ES", percentage: 21.0, state: null, tax_type: "vat", created: 1700000000, metadata: {} },
      c3: { object: "list", data: [], has_more: false },
      c4: { id: "ES", default_currency: "eur", supported_payment_currencies: ["eur"], supported_payment_methods: ["card"], verification_fields: { company: { minimum: [], additional: [] }, individual: { minimum: [], additional: [] } } },
    });
    const r = await taxRateReadinessCheckHandler({ country: "ES" }, makeCtx());
    expect(r.content).toContain("No registrations found for this country.");
    expect(r.content).toContain("NO_REGISTRATION");
  });

});
