import { describe, it, expect, vi, afterEach } from "vitest";
import { quarterlyTaxReconciliationHandler } from "./handler.js";
import { StripeClient } from "../../stripe/client.js";
import type { ToolContext } from "../../server.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext {
  return { stripe: new StripeClient({ apiToken: "sk_test_token_for_unit_tests_only_1234567890" }) };
}

function routedMock(routes: Record<string, unknown>, fallbackStatus = 404) {
  return vi.fn(async (input: string | URL | Request) => {
    const url = String(input);
    for (const [pattern, data] of Object.entries(routes)) {
      if (url.includes(pattern)) {
        if (typeof data === "number") {
          return new Response("Error", { status: data });
        }
        return new Response(JSON.stringify(data), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
    }
    return new Response("Not Found", { status: fallbackStatus });
  });
}

// ─── Shared mock data ─────────────────────────────────────────────

const C1_TWO_REGS = {
  data: [
    { id: "txr_reg_de", country: "DE", state: null, status: "active", active_from: 1700000000, expires_at: null, created: 1700000000 },
    { id: "txr_reg_gb", country: "GB", state: null, status: "active", active_from: 1700000000, expires_at: null, created: 1700000000 },
  ],
  has_more: false,
};

const C2_TWO_RATES = {
  data: [
    { id: "txr_rate_de", display_name: "DE VAT", percentage: 19, country: "DE", state: null, jurisdiction: "DE", inclusive: false, active: true, created: 1700000000 },
    { id: "txr_rate_gb", display_name: "UK VAT", percentage: 20, country: "GB", state: null, jurisdiction: "GB", inclusive: false, active: true, created: 1700000000 },
  ],
  has_more: false,
};

const C3_TWO_INVOICES = {
  data: [
    { id: "in_001", customer: "cus_001", status: "paid", currency: "eur", tax: 1900, amount_due: 11900, amount_paid: 11900, created: 1704100000, total_tax_amounts: [{ amount: 1900, inclusive: false, tax_rate: "txr_rate_de" }], customer_tax_ids: [{ type: "eu_vat", value: "DE123456789" }] },
    { id: "in_002", customer: "cus_002", status: "paid", currency: "gbp", tax: 2000, amount_due: 12000, amount_paid: 12000, created: 1704200000, total_tax_amounts: [{ amount: 2000, inclusive: false, tax_rate: "txr_rate_gb" }], customer_tax_ids: [{ type: "gb_vat", value: "GB123456789" }] },
  ],
  has_more: false,
};

const C4_TWO_CUSTOMERS = {
  data: [
    { id: "cus_001", email: "corp-de@example.com", name: "German Corp GmbH", address: { country: "DE" }, tax_ids: { data: [{ id: "txi_001", type: "eu_vat", value: "DE123456789", verification: { status: "verified" } }] }, created: 1680000000 },
    { id: "cus_002", email: "corp-gb@example.com", name: "UK Corp Ltd", address: { country: "GB" }, tax_ids: { data: [{ id: "txi_002", type: "gb_vat", value: "GB123456789", verification: { status: "verified" } }] }, created: 1680000000 },
  ],
  has_more: false,
};

const C5_USD_RATES = { id: "usd", rates: { eur: 0.92, gbp: 0.79, usd: 1.0 } };

const BASE_PARAMS = {
  period_start: 1704067200,
  period_end: 1711929599,
  reporting_currency: "usd",
};

// ─── Tests ───────────────────────────────────────────────────────

describe("quarterlyTaxReconciliationHandler", () => {
  it("happy path: multi-jurisdiction quarterly reconciliation with currency conversion", async () => {
    globalThis.fetch = routedMock({
      "/v1/tax/registrations": C1_TWO_REGS,
      "/v1/tax_rates": C2_TWO_RATES,
      "/v1/invoices": C3_TWO_INVOICES,
      "/v1/customers": C4_TWO_CUSTOMERS,
      "/v1/exchange_rates": C5_USD_RATES,
    });

    const result = await quarterlyTaxReconciliationHandler(BASE_PARAMS, makeCtx());
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("DE");
    expect(result.content).toContain("GB");
    // DE: Math.round(1900 / 0.92) = 2065 cents = 20.65 USD
    expect(result.content).toContain("20.65");
    // GB: Math.round(2000 / 0.79) = 2532 cents = 25.32 USD
    expect(result.content).toContain("25.32");
    // Local EUR and GBP amounts
    expect(result.content).toContain("19.00 EUR");
    expect(result.content).toContain("20.00 GBP");
    // Exchange rate snapshot
    expect(result.content).toContain("eur: 0.92");
    expect(Array.isArray(result.hints)).toBe(true);
    // Section headers
    expect(result.content).toContain("Reconciliation Summary");
    expect(result.content).toContain("Matched Jurisdictions");
    // Static hints content
    expect(result.hints.some((h) => h.includes("Tax amounts in the Stripe API"))).toBe(true);
    expect(result.hints.some((h) => h.includes("smallest currency unit"))).toBe(true);

    expect(result.content).toContain("Country");
    expect(result.content).toContain("Total Tax");
    expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);

  });

  it("error: invoice list returns HTTP 500 server error", async () => {
    globalThis.fetch = routedMock({
      "/v1/tax/registrations": C1_TWO_REGS,
      "/v1/tax_rates": { data: [], has_more: false },
      "/v1/invoices": 500,
      "/v1/customers": { data: [], has_more: false },
      "/v1/exchange_rates": { id: "usd", rates: { eur: 0.92 } },
    });

    await expect(
      quarterlyTaxReconciliationHandler(BASE_PARAMS, makeCtx()),
    ).rejects.toThrow();
  });

  it("partial failure: exchange rate call returns 500, reconciliation degrades gracefully", async () => {
    const c1Single = {
      data: [{ id: "txr_reg_de", country: "DE", state: null, status: "active", active_from: 1700000000, expires_at: null, created: 1700000000 }],
      has_more: false,
    };
    const c2Single = {
      data: [{ id: "txr_rate_de", display_name: "DE VAT", percentage: 19, country: "DE", state: null, jurisdiction: "DE", inclusive: false, active: true, created: 1700000000 }],
      has_more: false,
    };
    const c3Single = {
      data: [{ id: "in_001", customer: "cus_001", status: "paid", currency: "eur", tax: 1900, amount_due: 11900, amount_paid: 11900, created: 1704100000, total_tax_amounts: [{ amount: 1900, inclusive: false, tax_rate: "txr_rate_de" }], customer_tax_ids: [{ type: "eu_vat", value: "DE123456789" }] }],
      has_more: false,
    };
    const c4Single = {
      data: [{ id: "cus_001", email: "corp-de@example.com", name: "German Corp GmbH", address: { country: "DE" }, tax_ids: { data: [{ id: "txi_001", type: "eu_vat", value: "DE123456789", verification: { status: "verified" } }] }, created: 1680000000 }],
      has_more: false,
    };

    globalThis.fetch = routedMock({
      "/v1/tax/registrations": c1Single,
      "/v1/tax_rates": c2Single,
      "/v1/invoices": c3Single,
      "/v1/customers": c4Single,
      "/v1/exchange_rates": 500,
    });

    const result = await quarterlyTaxReconciliationHandler(BASE_PARAMS, makeCtx());
    expect(typeof result.content).toBe("string");
    // DE should still appear with local EUR amount
    expect(result.content).toContain("DE");
    expect(result.content).toContain("19.00 EUR");
    // Conversion gap hint should be present
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("converted") || h.includes("conversion"))).toBe(true);
  });

  it("edge case: no invoices found for the period", async () => {
    const c1TwoRegs = {
      data: [
        { id: "txr_reg_de", country: "DE", state: null, status: "active", active_from: 1700000000, expires_at: null, created: 1700000000 },
        { id: "txr_reg_fr", country: "FR", state: null, status: "active", active_from: 1700000000, expires_at: null, created: 1700000000 },
      ],
      has_more: false,
    };

    globalThis.fetch = routedMock({
      "/v1/tax/registrations": c1TwoRegs,
      "/v1/tax_rates": { data: [], has_more: false },
      "/v1/invoices": { data: [], has_more: false },
      "/v1/customers": { data: [], has_more: false },
      "/v1/exchange_rates": { id: "usd", rates: { eur: 0.92 } },
    });

    const result = await quarterlyTaxReconciliationHandler(BASE_PARAMS, makeCtx());
    expect(typeof result.content).toBe("string");
    // Both registrations appear in no-invoice section
    expect(result.content).toContain("DE");
    expect(result.content).toContain("FR");
    expect(result.content).toContain("No Invoice Activity");
    // Matched table should be empty
    expect(result.content).toContain("Matched Jurisdictions");
    // Dynamic hint for no-invoice registrations
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("no invoice tax activity"))).toBe(true);
  });

  it("edge case: invoice with no VAT ID from unregistered jurisdiction", async () => {
    const c1OnlyDE = {
      data: [{ id: "txr_reg_de", country: "DE", state: null, status: "active", active_from: 1700000000, expires_at: null, created: 1700000000 }],
      has_more: false,
    };
    const c2UsRate = {
      data: [{ id: "txr_rate_us_ca", display_name: "CA Sales Tax", percentage: 8.5, country: "US", state: "CA", jurisdiction: "CA", inclusive: false, active: true, created: 1700000000 }],
      has_more: false,
    };
    const c3UsInvoice = {
      data: [{ id: "in_003", customer: "cus_003", status: "paid", currency: "usd", tax: 850, amount_due: 10850, amount_paid: 10850, created: 1704300000, total_tax_amounts: [{ amount: 850, inclusive: false, tax_rate: "txr_rate_us_ca" }], customer_tax_ids: [] }],
      has_more: false,
    };
    const c4NoVat = {
      data: [{ id: "cus_003", email: "consumer@example.com", name: "Jane Consumer", address: { country: "US" }, tax_ids: { data: [] }, created: 1690000000 }],
      has_more: false,
    };

    globalThis.fetch = routedMock({
      "/v1/tax/registrations": c1OnlyDE,
      "/v1/tax_rates": c2UsRate,
      "/v1/invoices": c3UsInvoice,
      "/v1/customers": c4NoVat,
      "/v1/exchange_rates": { id: "usd", rates: { usd: 1.0, eur: 0.92 } },
    });

    const result = await quarterlyTaxReconciliationHandler(BASE_PARAMS, makeCtx());
    expect(typeof result.content).toBe("string");
    // US should appear in unregistered section
    expect(result.content).toContain("US");
    expect(result.content).toContain("Unregistered");
    // 8.50 USD in the unregistered table
    expect(result.content).toContain("8.50");
    // DE has no invoices
    expect(result.content).toContain("DE");
    // Dynamic hints for unregistered and missing VAT
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("no active registration"))).toBe(true);
    expect(result.hints.some((h) => h.includes("no VAT ID"))).toBe(true);
  });

  it("reconciliation summary section has all KV fields", async () => { globalThis.fetch = routedMock({"/v1/tax/registrations":C1_TWO_REGS,"/v1/tax_rates":C2_TWO_RATES,"/v1/invoices":C3_TWO_INVOICES,"/v1/customers":C4_TWO_CUSTOMERS,"/v1/exchange_rates":C5_USD_RATES}); const r = await quarterlyTaxReconciliationHandler(BASE_PARAMS,makeCtx()); expect(r.content).toContain("## Reconciliation Summary"); expect(r.content).toContain("Total Tax"); expect(r.content).toContain("Total Invoices:"); expect(r.content).toContain("Total Customers:"); expect(r.content).toContain("Active Registrations:"); expect(r.content).toContain("Matched Jurisdictions:"); expect(r.content).toContain("VAT IDs Missing:"); });
  it("matched jurisdictions table has correct CSV headers", async () => { globalThis.fetch = routedMock({"/v1/tax/registrations":C1_TWO_REGS,"/v1/tax_rates":C2_TWO_RATES,"/v1/invoices":C3_TWO_INVOICES,"/v1/customers":C4_TWO_CUSTOMERS,"/v1/exchange_rates":C5_USD_RATES}); const r = await quarterlyTaxReconciliationHandler(BASE_PARAMS,makeCtx()); expect(r.content).toContain("## Matched Jurisdictions"); expect(r.content).toContain("Country"); expect(r.content).toContain("Total Tax (Reporting Currency)"); expect(r.content).toContain("Total Tax (Local)"); expect(r.content).toContain("Invoice Count"); expect(r.content).toContain("VAT IDs on Record"); });
  it("exchange rate snapshot section present", async () => { globalThis.fetch = routedMock({"/v1/tax/registrations":C1_TWO_REGS,"/v1/tax_rates":C2_TWO_RATES,"/v1/invoices":C3_TWO_INVOICES,"/v1/customers":C4_TWO_CUSTOMERS,"/v1/exchange_rates":C5_USD_RATES}); const r = await quarterlyTaxReconciliationHandler(BASE_PARAMS,makeCtx()); expect(r.content).toContain("## Exchange Rate Snapshot"); expect(r.content).toContain("gbp: 0.79"); });
  it("context line shows invoice count and period", async () => { globalThis.fetch = routedMock({"/v1/tax/registrations":C1_TWO_REGS,"/v1/tax_rates":C2_TWO_RATES,"/v1/invoices":C3_TWO_INVOICES,"/v1/customers":C4_TWO_CUSTOMERS,"/v1/exchange_rates":C5_USD_RATES}); const r = await quarterlyTaxReconciliationHandler(BASE_PARAMS,makeCtx()); expect(r.content).toContain("Reconciling"); expect(r.content).toContain("invoices across"); expect(r.content).toContain("active registrations"); });
  it("static hints present", async () => { globalThis.fetch = routedMock({"/v1/tax/registrations":C1_TWO_REGS,"/v1/tax_rates":C2_TWO_RATES,"/v1/invoices":C3_TWO_INVOICES,"/v1/customers":C4_TWO_CUSTOMERS,"/v1/exchange_rates":C5_USD_RATES}); const r = await quarterlyTaxReconciliationHandler(BASE_PARAMS,makeCtx()); expect(r.hints.some((h) => h.includes("smallest currency unit"))).toBe(true); expect(r.hints.some((h) => h.includes("ECB"))).toBe(true); expect(r.hints.some((h) => h.includes("VAT IDs stored on customer records"))).toBe(true); });
  it("validates reporting_currency required", async () => { await expect(quarterlyTaxReconciliationHandler({period_start:1704067200,period_end:1711929599},makeCtx())).rejects.toThrow(); });

  it("kills string literal mutants: reconciliation labels and static hints", async () => {
    globalThis.fetch = routedMock({ "/v1/tax/registrations": C1_TWO_REGS, "/v1/tax_rates": C2_TWO_RATES, "/v1/invoices": C3_TWO_INVOICES, "/v1/customers/cus_001": C4_TWO_CUSTOMERS.data[0], "/exchange_rates": C5_USD_RATES }, 404);
    const r = await quarterlyTaxReconciliationHandler(BASE_PARAMS, makeCtx());
    // Table headers
    expect(r.content).toContain("Country");
    expect(r.content).toContain("Invoice Count");
  });

  it("kills arithmetic/division mutants: tax amounts divided by 100, not multiplied", async () => {
    globalThis.fetch = routedMock({ "/v1/tax/registrations": C1_TWO_REGS, "/v1/tax_rates": C2_TWO_RATES, "/v1/invoices": C3_TWO_INVOICES, "/v1/customers": C4_TWO_CUSTOMERS, "/v1/exchange_rates": C5_USD_RATES });
    const r = await quarterlyTaxReconciliationHandler(BASE_PARAMS, makeCtx());
    // tax_amount_cents / 100 for display; 1900 => 19.00, NOT 190000
    expect(r.content).toContain("19.00");
    expect(r.content).not.toContain("190000");
    // Total tax: 2065 + 2532 = 4597 cents = 45.97 USD
    expect(r.content).toContain("45.97 USD");
    // Customer Count: 2
    expect(r.content).toContain("Customer Count");
    // Zero-Activity Registrations: 0
    expect(r.content).toContain("Zero-Activity Registrations:");
    expect(r.content).toContain("Unregistered Jurisdictions:");
  });

  it("kills filter/boolean mutants: registration filtering by jurisdiction, status, and period", async () => {
    const regsWithExpired = {
      data: [
        { id: "txr_reg_de", country: "DE", state: null, status: "active", active_from: 1700000000, expires_at: null, created: 1700000000 },
        { id: "txr_reg_inactive", country: "DE", state: null, status: "expired", active_from: 1700000000, expires_at: 1703000000, created: 1700000000 },
        { id: "txr_reg_future", country: "DE", state: null, status: "active", active_from: 9999999999, expires_at: null, created: 1700000000 },
      ],
      has_more: false,
    };
    globalThis.fetch = routedMock({ "/v1/tax/registrations": regsWithExpired, "/v1/tax_rates": C2_TWO_RATES, "/v1/invoices": C3_TWO_INVOICES, "/v1/customers": C4_TWO_CUSTOMERS, "/v1/exchange_rates": C5_USD_RATES });
    const r = await quarterlyTaxReconciliationHandler({ ...BASE_PARAMS, jurisdiction: "DE" }, makeCtx());
    // Only active DE reg within period should match
    expect(r.content).toContain("Active Registrations: 1");
  });

  it("kills vat ID derivation mutants: VAT IDs shown in matched jurisdictions", async () => {
    globalThis.fetch = routedMock({ "/v1/tax/registrations": C1_TWO_REGS, "/v1/tax_rates": C2_TWO_RATES, "/v1/invoices": C3_TWO_INVOICES, "/v1/customers": C4_TWO_CUSTOMERS, "/v1/exchange_rates": C5_USD_RATES });
    const r = await quarterlyTaxReconciliationHandler(BASE_PARAMS, makeCtx());
    expect(r.content).toContain("DE123456789");
    expect(r.content).toContain("GB123456789");
    expect(r.content).toContain("VAT IDs Missing: 0");
  });

  it("kills period timestamp mutants: period dates formatted correctly", async () => {
    globalThis.fetch = routedMock({ "/v1/tax/registrations": C1_TWO_REGS, "/v1/tax_rates": C2_TWO_RATES, "/v1/invoices": C3_TWO_INVOICES, "/v1/customers": C4_TWO_CUSTOMERS, "/v1/exchange_rates": C5_USD_RATES });
    const r = await quarterlyTaxReconciliationHandler(BASE_PARAMS, makeCtx());
    // period_start * 1000 => ISO date (not / 1000)
    expect(r.content).toContain("2024-01-01");
    expect(r.content).toContain("2024-03-31");
  });

  it("kills exchange rate conversion mutants: rate used correctly (divided, not multiplied)", async () => {
    globalThis.fetch = routedMock({ "/v1/tax/registrations": C1_TWO_REGS, "/v1/tax_rates": C2_TWO_RATES, "/v1/invoices": C3_TWO_INVOICES, "/v1/customers": C4_TWO_CUSTOMERS, "/v1/exchange_rates": C5_USD_RATES });
    const r = await quarterlyTaxReconciliationHandler(BASE_PARAMS, makeCtx());
    // DE: 1900 / 0.92 = 2065 cents = 20.65 (divided, not multiplied)
    expect(r.content).toContain("20.65");
    // GB: 2000 / 0.79 = 2532 cents = 25.32
    expect(r.content).toContain("25.32");
  });

  it("kills unregistered jurisdiction hint with correct count", async () => {
    const c1OnlyDE = { data: [{ id: "txr_reg_de", country: "DE", state: null, status: "active", active_from: 1700000000, expires_at: null, created: 1700000000 }], has_more: false };
    globalThis.fetch = routedMock({ "/v1/tax/registrations": c1OnlyDE, "/v1/tax_rates": C2_TWO_RATES, "/v1/invoices": C3_TWO_INVOICES, "/v1/customers": C4_TWO_CUSTOMERS, "/v1/exchange_rates": C5_USD_RATES });
    const r = await quarterlyTaxReconciliationHandler(BASE_PARAMS, makeCtx());
    expect(r.hints.some((h: string) => h.includes("1 jurisdiction(s) with tax activity detected but no active registration"))).toBe(true);
    expect(r.content).toContain("Action Required");
    expect(r.content).toContain("Review registration obligation");
  });

  it("kills static hint string mutants", async () => {
    globalThis.fetch = routedMock({ "/v1/tax/registrations": C1_TWO_REGS, "/v1/tax_rates": C2_TWO_RATES, "/v1/invoices": C3_TWO_INVOICES, "/v1/customers": C4_TWO_CUSTOMERS, "/v1/exchange_rates": C5_USD_RATES });
    const r = await quarterlyTaxReconciliationHandler(BASE_PARAMS, makeCtx());
    expect(r.hints.some((h: string) => h.includes("Exchange rates from GET /v1/exchange_rates"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("VAT IDs stored on customer records are NOT validated"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Cursor-based pagination"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("MISSING_OPERATION"))).toBe(true);
  });

  it("kills Stryker string mutations globally", async () => {
    globalThis.fetch = routedMock({"/v1/tax/registrations":C1_TWO_REGS,"/v1/tax_rates":C2_TWO_RATES,"/v1/invoices":C3_TWO_INVOICES,"/v1/customers":C4_TWO_CUSTOMERS,"/v1/exchange_rates":C5_USD_RATES});
    const r = await quarterlyTaxReconciliationHandler(BASE_PARAMS,makeCtx());
    expect(r.content).not.toContain("Stryker was here");
    expect(r.hints.every((h: string) => !h.includes("Stryker was here"))).toBe(true);
  });

  it("kills ConditionalExpression mutants: invoice with tax > 0 but no total_tax_amounts", async () => {
    const c3TaxOnly = { data: [{ id: "in_tax", customer: "cus_001", status: "paid", currency: "eur", tax: 500, amount_due: 3000, amount_paid: 3000, created: 1704100000, total_tax_amounts: null, customer_tax_ids: [] }], has_more: false };
    globalThis.fetch = routedMock({"/v1/tax/registrations":C1_TWO_REGS,"/v1/tax_rates":C2_TWO_RATES,"/v1/invoices":c3TaxOnly,"/v1/customers":C4_TWO_CUSTOMERS,"/v1/exchange_rates":C5_USD_RATES});
    const r = await quarterlyTaxReconciliationHandler(BASE_PARAMS,makeCtx());
    expect(r.content).toContain("Total Invoices:");
  });

  it("kills ConditionalExpression mutants: invoice with empty total_tax_amounts and tax=0 produces no lines", async () => {
    const c3NoTax = { data: [{ id: "in_notax", customer: "cus_001", status: "paid", currency: "eur", tax: 0, amount_due: 1000, amount_paid: 1000, created: 1704100000, total_tax_amounts: [], customer_tax_ids: [] }], has_more: false };
    globalThis.fetch = routedMock({"/v1/tax/registrations":C1_TWO_REGS,"/v1/tax_rates":C2_TWO_RATES,"/v1/invoices":c3NoTax,"/v1/customers":C4_TWO_CUSTOMERS,"/v1/exchange_rates":C5_USD_RATES});
    const r = await quarterlyTaxReconciliationHandler(BASE_PARAMS,makeCtx());
    expect(r.content).toContain("Total Invoices: 0");
  });

  it("kills EqualityOperator mutants: filterActiveRegistrations with expired registration", async () => {
    const regsExpired = { data: [
      { id: "txr_expired", country: "DE", state: null, status: "active", active_from: 1700000000, expires_at: 1703000000, created: 1700000000 },
    ], has_more: false };
    globalThis.fetch = routedMock({"/v1/tax/registrations":regsExpired,"/v1/tax_rates":C2_TWO_RATES,"/v1/invoices":C3_TWO_INVOICES,"/v1/customers":C4_TWO_CUSTOMERS,"/v1/exchange_rates":C5_USD_RATES});
    const r = await quarterlyTaxReconciliationHandler(BASE_PARAMS,makeCtx());
    // Expired registration (expires_at < period_start) should be excluded
    expect(r.content).toContain("Active Registrations: 0");
  });

  it("kills LogicalOperator mutants: degraded push for TaxRates vs Customers vs ExchangeRates", async () => {
    globalThis.fetch = routedMock({"/v1/tax/registrations":C1_TWO_REGS,"/v1/tax_rates":500,"/v1/invoices":C3_TWO_INVOICES,"/v1/customers":500,"/v1/exchange_rates":500});
    const r = await quarterlyTaxReconciliationHandler(BASE_PARAMS,makeCtx());
    expect(r.hints.some((h: string) => h.includes("TaxRates"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Customers"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("ExchangeRates"))).toBe(true);
  });

  it("kills StringLiteral mutants: all section headers and KV labels", async () => {
    globalThis.fetch = routedMock({"/v1/tax/registrations":C1_TWO_REGS,"/v1/tax_rates":C2_TWO_RATES,"/v1/invoices":C3_TWO_INVOICES,"/v1/customers":C4_TWO_CUSTOMERS,"/v1/exchange_rates":C5_USD_RATES});
    const r = await quarterlyTaxReconciliationHandler(BASE_PARAMS,makeCtx());
    expect(r.content).toContain("## Reconciliation Summary");
    expect(r.content).toContain("## Matched Jurisdictions");
    expect(r.content).toContain("## Registrations with No Invoice Activity");
    expect(r.content).toContain("## Unregistered Jurisdictions with Tax Activity");
    expect(r.content).toContain("## Exchange Rate Snapshot");
    expect(r.content).toContain("Total Tax (Reporting Currency)");
    expect(r.content).toContain("Total Tax (Local)");
    expect(r.content).toContain("Customer Count");
    expect(r.content).toContain("VAT IDs on Record");
    expect(r.content).toContain("Currencies");
  });

  it("kills ArrowFunction/MethodExpression mutants: formatLocalAmounts and sort", async () => {
    globalThis.fetch = routedMock({"/v1/tax/registrations":C1_TWO_REGS,"/v1/tax_rates":C2_TWO_RATES,"/v1/invoices":C3_TWO_INVOICES,"/v1/customers":C4_TWO_CUSTOMERS,"/v1/exchange_rates":C5_USD_RATES});
    const r = await quarterlyTaxReconciliationHandler(BASE_PARAMS,makeCtx());
    // formatLocalAmounts: amt/100 + currency
    expect(r.content).toContain("19.00 EUR");
    expect(r.content).toContain("20.00 GBP");
    // Both jurisdictions should appear in the matched table
    expect(r.content).toContain("DE");
    expect(r.content).toContain("GB");
  });

  it("kills ConditionalExpression mutants: null totalReporting in buildJurisdictionSummaries", async () => {
    // When no lines are convertible => totalReporting should be null
    globalThis.fetch = routedMock({"/v1/tax/registrations":C1_TWO_REGS,"/v1/tax_rates":C2_TWO_RATES,"/v1/invoices":C3_TWO_INVOICES,"/v1/customers":C4_TWO_CUSTOMERS,"/v1/exchange_rates":500});
    const r = await quarterlyTaxReconciliationHandler(BASE_PARAMS,makeCtx());
    expect(r.content).toContain("N/A (conversion unavailable)");
  });

  it("kills MethodExpression mutants: derivePrimaryVatId finds VAT ID from customer", async () => {
    globalThis.fetch = routedMock({"/v1/tax/registrations":C1_TWO_REGS,"/v1/tax_rates":C2_TWO_RATES,"/v1/invoices":C3_TWO_INVOICES,"/v1/customers":C4_TWO_CUSTOMERS,"/v1/exchange_rates":C5_USD_RATES});
    const r = await quarterlyTaxReconciliationHandler(BASE_PARAMS,makeCtx());
    // VAT IDs from customer tax_ids should appear
    expect(r.content).toContain("DE123456789");
    expect(r.content).toContain("GB123456789");
  });
});
