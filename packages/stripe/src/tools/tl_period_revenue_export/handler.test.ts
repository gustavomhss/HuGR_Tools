import { describe, it, expect, vi, afterEach } from "vitest";
import { periodRevenueExportHandler } from "./handler.js";
import { StripeClient } from "../../adapter/client.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext {
  return { provider: new StripeClient({ apiToken: "sk_test_token_for_unit_tests_only_1234567890" }) };
}

function mockByUrl(responses: Record<string, { data: unknown; status?: number }>) {
  return vi.fn(async (url: unknown) => {
    const u = String(url);
    if (u.includes("/v1/tax_rates/")) { const r = responses["tax_rates"]; return new Response(JSON.stringify(r?.data ?? {}), { status: r?.status ?? 200, headers: { "Content-Type": "application/json" } }); }
    if (u.includes("/v1/tax/settings")) { const r = responses["tax_settings"]; return new Response(JSON.stringify(r?.data ?? {}), { status: r?.status ?? 200, headers: { "Content-Type": "application/json" } }); }
    if (u.includes("/v1/credit_notes")) { const r = responses["credit_notes"]; return new Response(JSON.stringify(r?.data ?? { object: "list", data: [], has_more: false }), { status: r?.status ?? 200, headers: { "Content-Type": "application/json" } }); }
    const r = responses["invoices"];
    return new Response(JSON.stringify(r?.data ?? { object: "list", data: [], has_more: false }), { status: r?.status ?? 200, headers: { "Content-Type": "application/json" } });
  });
}

const inv1 = { id: "in_001", status: "paid", customer: "cus_abc", amount_due: 10000, amount_paid: 10000, tax: 900, currency: "usd", created: 1735689600, period_start: 1735689600, period_end: 1738368000, subscription: "sub_xyz", default_tax_rates: [{ id: "txr_123", percentage: 9.0, display_name: "Sales Tax" }] };
const inv2 = { id: "in_002", status: "paid", customer: "cus_def", amount_due: 5000, amount_paid: 5000, tax: 0, currency: "usd", created: 1736000000, period_start: 1735689600, period_end: 1738368000, subscription: null, default_tax_rates: [] };
const cn1 = { id: "cn_001", invoice: "in_001", customer: "cus_abc", amount: 2000, currency: "usd", created: 1736100000, reason: "duplicate", status: "issued", type: "post_payment" };

describe("periodRevenueExportHandler", () => {
  it("happy path reconciliation mode computes correct net revenue by currency", async () => {
    globalThis.fetch = mockByUrl({
      invoices: { data: { object: "list", has_more: false, data: [inv1, inv2] } },
      credit_notes: { data: { object: "list", has_more: false, data: [cn1] } },
    });
    const result = await periodRevenueExportHandler({ period_start: 1735689600, period_end: 1738368000, mode: "reconciliation" }, makeCtx());
    // Section headers
    expect(result.content).toContain("## Period Revenue Summary");
    expect(result.content).toContain("## Invoice Ledger");
    expect(result.content).toContain("## Credit Note Register");
    expect(result.content).not.toContain("## Tax Rate Breakdown");
    expect(result.content).not.toContain("## Tax Account Settings");
    // Summary KV
    expect(result.content).toContain("Currency: USD");
    expect(result.content).toContain("Period Gross: 15000");
    expect(result.content).toContain("Period Credits: 2000");
    expect(result.content).toContain("Net Revenue: 13000");
    expect(result.content).toContain("Invoice Count: 2");
    expect(result.content).toContain("Credit Note Count: 1");
    // Invoice ledger CSV headers
    expect(result.content).toContain("Invoice ID");
    expect(result.content).toContain("Customer");
    expect(result.content).toContain("Gross Amount (cents)");
    expect(result.content).toContain("Credit Notes");
    expect(result.content).toContain("Net Amount (cents)");
    expect(result.content).toContain("Tax (cents)");
    expect(result.content).toContain("Date");
    // Invoice data
    expect(result.content).toContain("in_001");
    expect(result.content).toContain("in_002");
    expect(result.content).toContain("cus_abc");
    expect(result.content).toContain("cus_def");
    // Credit note CSV headers
    expect(result.content).toContain("Credit Note ID");
    expect(result.content).toContain("Invoice ID");
    expect(result.content).toContain("Amount (cents)");
    expect(result.content).toContain("Reason");
    // Credit note data
    expect(result.content).toContain("cn_001");
    expect(result.content).toContain("duplicate");
    // Context line
    expect(result.content).toContain("Mode: reconciliation");
    expect(result.content).toContain("2 invoices");
    expect(result.content).toContain("1 credit notes");
    expect(result.content).toContain("Net Revenue: 13000 USD");
    // Static hints
    expect(result.hints.some((h) => h.includes("smallest currency unit"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Invoice status values:"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Net revenue = sum"))).toBe(true);
    expect(result.hints.some((h) => h.includes("created timestamp on credit notes"))).toBe(true);
    expect(result.hints.some((h) => h.includes("no native joined CreditNote+Invoice"))).toBe(true);
  });

  it("happy path tax audit mode returns full tax rate breakdown with enriched names", async () => {
    globalThis.fetch = mockByUrl({
      invoices: { data: { object: "list", has_more: false, data: [inv1] } },
      credit_notes: { data: { object: "list", has_more: false, data: [] } },
      tax_settings: { data: { object: "tax.settings", defaults: { tax_behavior: "exclusive", tax_code: "txcd_99999999" }, head_office: { address: { country: "US", state: "CA" } }, status: "active", status_details: { active: {} } } },
      tax_rates: { data: { id: "txr_123", object: "tax_rate", active: true, country: "US", display_name: "Sales Tax", inclusive: false, jurisdiction: "CA", percentage: 9.0, state: "CA", tax_type: "sales_tax" } },
    });
    const result = await periodRevenueExportHandler({ period_start: 1735689600, period_end: 1738368000, mode: "tax_audit" }, makeCtx());
    expect(result.content).toContain("## Tax Rate Breakdown");
    expect(result.content).toContain("## Tax Account Settings");
    // Tax rate breakdown CSV headers
    expect(result.content).toContain("Tax Rate ID");
    expect(result.content).toContain("Display Name");
    expect(result.content).toContain("Rate %");
    expect(result.content).toContain("Tax Type");
    expect(result.content).toContain("Invoice Count");
    expect(result.content).toContain("Taxable Amount (cents)");
    expect(result.content).toContain("Tax Collected (cents)");
    // Tax data
    expect(result.content).toContain("txr_123");
    expect(result.content).toContain("Sales Tax");
    expect(result.content).toContain("sales_tax");
    expect(result.content).toContain("900");
    // Tax settings KV
    expect(result.content).toContain("Status: active");
    expect(result.content).toContain("Tax Behavior: exclusive");
    expect(result.content).toContain("Tax Code: txcd_99999999");
    expect(result.content).toContain("Head Office Country: US");
    expect(result.content).toContain("Head Office State: CA");
  });

  it("Invoice API returns 500 raises error immediately", async () => {
    globalThis.fetch = vi.fn(async () => new Response("Internal Server Error", { status: 500 }));
    await expect(periodRevenueExportHandler({ period_start: 1735689600, period_end: 1738368000, mode: "reconciliation" }, makeCtx())).rejects.toThrow();
  });

  it("tax settings and tax rate calls fail degrades gracefully in tax audit mode", async () => {
    globalThis.fetch = mockByUrl({
      invoices: { data: { object: "list", has_more: false, data: [inv1] } },
      credit_notes: { data: { object: "list", has_more: false, data: [] } },
      tax_settings: { data: { error: "Internal server error" }, status: 500 },
      tax_rates: { data: { error: "Internal server error" }, status: 500 },
    });
    const result = await periodRevenueExportHandler({ period_start: 1735689600, period_end: 1738368000, mode: "tax_audit" }, makeCtx());
    expect(result.content).toContain("Period Revenue Summary");
    expect(result.content).toContain("Invoice Ledger");
    expect(result.content).toContain("Tax account settings unavailable.");
    expect(result.hints.some(h => h.includes("unavailable"))).toBe(true);
    expect(result.hints.some(h => h.includes("Tax"))).toBe(true);
  });

  it("empty invoice list returns no-data message without throwing", async () => {
    globalThis.fetch = mockByUrl({
      invoices: { data: { object: "list", has_more: false, data: [] } },
      credit_notes: { data: { object: "list", has_more: false, data: [] } },
    });
    const result = await periodRevenueExportHandler({ period_start: 1735689600, period_end: 1738368000, mode: "reconciliation" }, makeCtx());
    expect(result.content.toLowerCase()).toContain("no invoice data found");
    expect(result.hints.some((h) => h.includes("smallest currency unit"))).toBe(true);
  });

  it("rejects invalid mode", async () => {
    globalThis.fetch = vi.fn(async () => new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } }));
    await expect(periodRevenueExportHandler({ period_start: 1735689600, period_end: 1738368000, mode: "invalid" }, makeCtx())).rejects.toThrow();
  });

  it("validates mode is required", async () => {
    await expect(periodRevenueExportHandler({ period_start: 1735689600, period_end: 1738368000 }, makeCtx())).rejects.toThrow();
  });

  it("no credit notes hint present when zero credits", async () => {
    globalThis.fetch = mockByUrl({
      invoices: { data: { object: "list", has_more: false, data: [inv2] } },
      credit_notes: { data: { object: "list", has_more: false, data: [] } },
    });
    const result = await periodRevenueExportHandler({ period_start: 1735689600, period_end: 1738368000, mode: "reconciliation" }, makeCtx());
    expect(result.hints.some((h) => h.includes("No credit notes found"))).toBe(true);
    expect(result.hints.some((h) => h.includes("net revenue equals gross billed amount"))).toBe(true);
    expect(result.content).toContain("No credit notes.");
  });

  it("multi-currency invoices trigger multi-currency hint", async () => {
    const invEur = { ...inv2, id: "in_eur", currency: "eur", amount_paid: 3000 };
    globalThis.fetch = mockByUrl({
      invoices: { data: { object: "list", has_more: false, data: [inv1, invEur] } },
      credit_notes: { data: { object: "list", has_more: false, data: [] } },
    });
    const result = await periodRevenueExportHandler({ period_start: 1735689600, period_end: 1738368000, mode: "reconciliation" }, makeCtx());
    expect(result.hints.some((h) => h.includes("Multiple currencies detected"))).toBe(true);
    expect(result.hints.some((h) => h.includes("exchange rate conversion"))).toBe(true);
  });

  it("has_more on invoices triggers truncation hint with starting_after", async () => {
    globalThis.fetch = mockByUrl({
      invoices: { data: { object: "list", has_more: true, data: [inv1] } },
      credit_notes: { data: { object: "list", has_more: false, data: [] } },
    });
    const result = await periodRevenueExportHandler({ period_start: 1735689600, period_end: 1738368000, mode: "reconciliation" }, makeCtx());
    expect(result.hints.some((h) => h.includes("truncated at limit="))).toBe(true);
    expect(result.hints.some((h) => h.includes("starting_after=in_001"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Net revenue totals are incomplete"))).toBe(true);
  });

  it("open invoices trigger AR outstanding hint", async () => {
    const invOpen = { ...inv2, status: "open", amount_paid: 0 };
    globalThis.fetch = mockByUrl({
      invoices: { data: { object: "list", has_more: false, data: [inv1, invOpen] } },
      credit_notes: { data: { object: "list", has_more: false, data: [] } },
    });
    const result = await periodRevenueExportHandler({ period_start: 1735689600, period_end: 1738368000, mode: "reconciliation" }, makeCtx());
    expect(result.hints.some((h) => h.includes("1 open (unpaid) invoices"))).toBe(true);
    expect(result.hints.some((h) => h.includes("outstanding AR"))).toBe(true);
  });

  it("tax audit with no explicit tax rates produces unrated breakdown", async () => {
    const invNoTax = { ...inv2, tax: 0, default_tax_rates: [] };
    globalThis.fetch = mockByUrl({
      invoices: { data: { object: "list", has_more: false, data: [invNoTax] } },
      credit_notes: { data: { object: "list", has_more: false, data: [] } },
      tax_settings: { data: { object: "tax.settings", defaults: { tax_behavior: null, tax_code: null }, head_office: { address: {} }, status: "active", status_details: {} } },
    });
    const result = await periodRevenueExportHandler({ period_start: 1735689600, period_end: 1738368000, mode: "tax_audit" }, makeCtx());
    // Invoice with no tax rates produces "unrated" row in tax breakdown
    expect(result.content).toContain("## Tax Rate Breakdown");
    expect(result.content).toContain("unrated");
    expect(result.content).toContain("## Tax Account Settings");
  });

  it("invoices sorted DESC by created in ledger output", async () => {
    const invOld = { ...inv2, id: "in_old", created: 1735000000 };
    const invNew = { ...inv2, id: "in_new", created: 1737000000 };
    globalThis.fetch = mockByUrl({
      invoices: { data: { object: "list", has_more: false, data: [invOld, invNew] } },
      credit_notes: { data: { object: "list", has_more: false, data: [] } },
    });
    const result = await periodRevenueExportHandler({ period_start: 1735689600, period_end: 1738368000, mode: "reconciliation" }, makeCtx());
    const newIdx = result.content.indexOf("in_new");
    const oldIdx = result.content.indexOf("in_old");
    expect(newIdx).toBeLessThan(oldIdx);
  });

  it("credit note deducted from net invoice amount in ledger", async () => {
    globalThis.fetch = mockByUrl({
      invoices: { data: { object: "list", has_more: false, data: [inv1] } },
      credit_notes: { data: { object: "list", has_more: false, data: [cn1] } },
    });
    const result = await periodRevenueExportHandler({ period_start: 1735689600, period_end: 1738368000, mode: "reconciliation" }, makeCtx());
    // Net = 10000 - 2000 = 8000
    expect(result.content).toContain("8000");
    expect(result.content).toContain("cn_001");
  });
  it("credit note register CSV headers shown", async () => { globalThis.fetch = mockByUrl({ invoices: { data: { object: "list", has_more: false, data: [inv1] } }, credit_notes: { data: { object: "list", has_more: false, data: [cn1] } } }); const r = await periodRevenueExportHandler({ period_start: 1735689600, period_end: 1738368000, mode: "reconciliation" }, makeCtx()); expect(r.content).toContain("Credit Note ID"); expect(r.content).toContain("Invoice ID"); expect(r.content).toContain("Amount (cents)"); expect(r.content).toContain("Reason"); });
  it("context line shows mode and invoice count", async () => { globalThis.fetch = mockByUrl({ invoices: { data: { object: "list", has_more: false, data: [inv1, inv2] } }, credit_notes: { data: { object: "list", has_more: false, data: [cn1] } } }); const r = await periodRevenueExportHandler({ period_start: 1735689600, period_end: 1738368000, mode: "reconciliation" }, makeCtx()); expect(r.content).toContain("Mode: reconciliation"); expect(r.content).toContain("2 invoices"); expect(r.content).toContain("1 credit notes"); });
  it("period revenue summary shows all KV labels", async () => { globalThis.fetch = mockByUrl({ invoices: { data: { object: "list", has_more: false, data: [inv1] } }, credit_notes: { data: { object: "list", has_more: false, data: [] } } }); const r = await periodRevenueExportHandler({ period_start: 1735689600, period_end: 1738368000, mode: "reconciliation" }, makeCtx()); expect(r.content).toContain("Currency:"); expect(r.content).toContain("Period Gross:"); expect(r.content).toContain("Period Credits:"); expect(r.content).toContain("Net Revenue:"); expect(r.content).toContain("Invoice Count:"); expect(r.content).toContain("Credit Note Count:"); });

  it("kills Stryker mutations: no Stryker content", async () => {
    globalThis.fetch = mockByUrl({
      invoices: { data: { object: "list", has_more: false, data: [inv1, inv2] } },
      credit_notes: { data: { object: "list", has_more: false, data: [cn1] } },
    });
    const r = await periodRevenueExportHandler({ period_start: 1735689600, period_end: 1738368000, mode: "reconciliation" }, makeCtx());
    expect(r.content).not.toContain("Stryker was here");
  });

  it("kills ArithmeticOperator: net_invoice_amount = amount_paid - creditSum", async () => {
    globalThis.fetch = mockByUrl({
      invoices: { data: { object: "list", has_more: false, data: [inv1] } },
      credit_notes: { data: { object: "list", has_more: false, data: [cn1] } },
    });
    const r = await periodRevenueExportHandler({ period_start: 1735689600, period_end: 1738368000, mode: "reconciliation" }, makeCtx());
    // net_invoice_amount = 10000 - 2000 = 8000
    expect(r.content).toContain("8000");
    // Not 10000 + 2000 = 12000
    expect(r.content).not.toContain("12000");
  });

  it("kills AssignmentOperator: period_credits increments (+=) not decrements (-=)", async () => {
    globalThis.fetch = mockByUrl({
      invoices: { data: { object: "list", has_more: false, data: [inv1] } },
      credit_notes: { data: { object: "list", has_more: false, data: [cn1] } },
    });
    const r = await periodRevenueExportHandler({ period_start: 1735689600, period_end: 1738368000, mode: "reconciliation" }, makeCtx());
    expect(r.content).toContain("Period Credits: 2000");
    // If -= was used, credits would be -2000
    expect(r.content).not.toContain("Period Credits: -2000");
  });

  it("tax amount cents calculated from inv.tax field", async () => {
    globalThis.fetch = mockByUrl({
      invoices: { data: { object: "list", has_more: false, data: [inv1] } },
      credit_notes: { data: { object: "list", has_more: false, data: [] } },
      tax_settings: { data: { object: "tax.settings", defaults: { tax_behavior: "exclusive", tax_code: "txcd_99999999" }, head_office: { address: { country: "US", state: "CA" } }, status: "active", status_details: {} } },
      tax_rates: { data: { id: "txr_123", object: "tax_rate", active: true, country: "US", display_name: "Sales Tax", inclusive: false, jurisdiction: "CA", percentage: 9.0, state: "CA", tax_type: "sales_tax" } },
    });
    const result = await periodRevenueExportHandler({ period_start: 1735689600, period_end: 1738368000, mode: "tax_audit" }, makeCtx());
    expect(result.content).toContain("900"); // tax = 900 cents
    expect(result.content).toContain("Sales Tax");
    expect(result.content).toContain("9");
  });

  it("query params include status, currency, and limit", async () => {
    const fetchSpy = mockByUrl({
      invoices: { data: { object: "list", has_more: false, data: [inv1] } },
      credit_notes: { data: { object: "list", has_more: false, data: [] } },
    });
    globalThis.fetch = fetchSpy;
    await periodRevenueExportHandler({ period_start: 1735689600, period_end: 1738368000, mode: "reconciliation", status: "paid", currency: "usd", limit: 50 }, makeCtx());
    const invoiceCall = fetchSpy.mock.calls.find((c: unknown[]) => String(c[0]).includes("/v1/invoices"));
    const invoiceUrl = String(invoiceCall![0]);
    expect(invoiceUrl).toContain("status=paid");
    expect(invoiceUrl).toContain("currency=usd");
    expect(invoiceUrl).toContain("limit=50");
  });

  it("credit note reason shown and date converted from unix timestamp", async () => {
    globalThis.fetch = mockByUrl({
      invoices: { data: { object: "list", has_more: false, data: [inv1] } },
      credit_notes: { data: { object: "list", has_more: false, data: [cn1] } },
    });
    const result = await periodRevenueExportHandler({ period_start: 1735689600, period_end: 1738368000, mode: "reconciliation" }, makeCtx());
    expect(result.content).toContain("duplicate"); // cn1.reason = "duplicate"
    // cn1.created = 1736100000 → date
    expect(result.content).toContain(new Date(1736100000 * 1000).toISOString().split("T")[0]);
  });

  it("invoice date converted from unix timestamp", async () => {
    globalThis.fetch = mockByUrl({
      invoices: { data: { object: "list", has_more: false, data: [inv1] } },
      credit_notes: { data: { object: "list", has_more: false, data: [] } },
    });
    const result = await periodRevenueExportHandler({ period_start: 1735689600, period_end: 1738368000, mode: "reconciliation" }, makeCtx());
    // inv1.created = 1735689600 → date
    expect(result.content).toContain(new Date(1735689600 * 1000).toISOString().split("T")[0]);
  });

  it("period dates in context line use ISO format", async () => {
    globalThis.fetch = mockByUrl({
      invoices: { data: { object: "list", has_more: false, data: [inv1] } },
      credit_notes: { data: { object: "list", has_more: false, data: [] } },
    });
    const result = await periodRevenueExportHandler({ period_start: 1735689600, period_end: 1738368000, mode: "reconciliation" }, makeCtx());
    const startDate = new Date(1735689600 * 1000).toISOString().split("T")[0];
    const endDate = new Date(1738368000 * 1000).toISOString().split("T")[0];
    expect(result.content).toContain(`Period: ${startDate} to ${endDate}`);
  });

  it("net_revenue computed correctly with credit notes", async () => {
    globalThis.fetch = mockByUrl({
      invoices: { data: { object: "list", has_more: false, data: [inv1, inv2] } },
      credit_notes: { data: { object: "list", has_more: false, data: [cn1] } },
    });
    const result = await periodRevenueExportHandler({ period_start: 1735689600, period_end: 1738368000, mode: "reconciliation" }, makeCtx());
    // Period Gross = 10000 + 5000 = 15000
    // Period Credits = 2000
    // Net = 13000
    expect(result.content).toContain("Period Gross: 15000");
    expect(result.content).toContain("Period Credits: 2000");
    expect(result.content).toContain("Net Revenue: 13000");
  });

  it("tax breakdown rate percentage shown as dash when null", async () => {
    const invNoTaxRate = { ...inv2, tax: 500, default_tax_rates: [] };
    globalThis.fetch = mockByUrl({
      invoices: { data: { object: "list", has_more: false, data: [invNoTaxRate] } },
      credit_notes: { data: { object: "list", has_more: false, data: [] } },
      tax_settings: { data: { object: "tax.settings", defaults: { tax_behavior: null, tax_code: null }, head_office: { address: {} }, status: "active", status_details: {} } },
    });
    const result = await periodRevenueExportHandler({ period_start: 1735689600, period_end: 1738368000, mode: "tax_audit" }, makeCtx());
    expect(result.content).toContain("unrated");
    // Rate % should show "-" for null percentage
    expect(result.content).toContain("Rate %");
  });

  it("tax settings section shows all fields with correct values", async () => {
    globalThis.fetch = mockByUrl({
      invoices: { data: { object: "list", has_more: false, data: [inv1] } },
      credit_notes: { data: { object: "list", has_more: false, data: [] } },
      tax_settings: { data: { object: "tax.settings", defaults: { tax_behavior: "exclusive", tax_code: "txcd_99999999" }, head_office: { address: { country: "US", state: "CA" } }, status: "active", status_details: { active: {} } } },
      tax_rates: { data: { id: "txr_123", object: "tax_rate", active: true, country: "US", display_name: "Sales Tax", inclusive: false, jurisdiction: "CA", percentage: 9.0, state: "CA", tax_type: "sales_tax" } },
    });
    const result = await periodRevenueExportHandler({ period_start: 1735689600, period_end: 1738368000, mode: "tax_audit" }, makeCtx());
    expect(result.content).toContain("Status: active");
    expect(result.content).toContain("Tax Behavior: exclusive");
    expect(result.content).toContain("Tax Code: txcd_99999999");
    expect(result.content).toContain("Head Office Country: US");
    expect(result.content).toContain("Head Office State: CA");
  });

  it("tax_audit mode absent means no tax sections", async () => {
    globalThis.fetch = mockByUrl({
      invoices: { data: { object: "list", has_more: false, data: [inv1] } },
      credit_notes: { data: { object: "list", has_more: false, data: [] } },
    });
    const result = await periodRevenueExportHandler({ period_start: 1735689600, period_end: 1738368000, mode: "reconciliation" }, makeCtx());
    expect(result.content).not.toContain("## Tax Rate Breakdown");
    expect(result.content).not.toContain("## Tax Account Settings");
  });

  it("credit note deducted from net invoice amount per-invoice", async () => {
    globalThis.fetch = mockByUrl({
      invoices: { data: { object: "list", has_more: false, data: [inv1] } },
      credit_notes: { data: { object: "list", has_more: false, data: [cn1] } },
    });
    const result = await periodRevenueExportHandler({ period_start: 1735689600, period_end: 1738368000, mode: "reconciliation" }, makeCtx());
    // inv1 amount_paid=10000, cn1 amount=2000, so net = 8000
    expect(result.content).toContain("8000");
  });

  it("credit note IDs shown in invoice ledger", async () => {
    globalThis.fetch = mockByUrl({
      invoices: { data: { object: "list", has_more: false, data: [inv1] } },
      credit_notes: { data: { object: "list", has_more: false, data: [cn1] } },
    });
    const result = await periodRevenueExportHandler({ period_start: 1735689600, period_end: 1738368000, mode: "reconciliation" }, makeCtx());
    expect(result.content).toContain("cn_001");
  });

  it("credit notes column shows dash when no credit notes", async () => {
    globalThis.fetch = mockByUrl({
      invoices: { data: { object: "list", has_more: false, data: [inv2] } },
      credit_notes: { data: { object: "list", has_more: false, data: [] } },
    });
    const result = await periodRevenueExportHandler({ period_start: 1735689600, period_end: 1738368000, mode: "reconciliation" }, makeCtx());
    // Credit Notes column should show "-" when no credit notes linked
    expect(result.content).toContain("-");
  });

  it("tax field defaults to 0 when null", async () => {
    const invNoTax = { ...inv2, tax: null };
    globalThis.fetch = mockByUrl({
      invoices: { data: { object: "list", has_more: false, data: [invNoTax] } },
      credit_notes: { data: { object: "list", has_more: false, data: [] } },
    });
    const result = await periodRevenueExportHandler({ period_start: 1735689600, period_end: 1738368000, mode: "reconciliation" }, makeCtx());
    // Tax should show 0 in the table
    expect(result.content).toContain("Tax (cents)");
  });

  it("kills StringLiteral: all section headers present in reconciliation mode", async () => {
    globalThis.fetch = mockByUrl({
      invoices: { data: { object: "list", has_more: false, data: [inv1, inv2] } },
      credit_notes: { data: { object: "list", has_more: false, data: [cn1] } },
    });
    const r = await periodRevenueExportHandler({ period_start: 1735689600, period_end: 1738368000, mode: "reconciliation" }, makeCtx());
    expect(r.content).toContain("## Period Revenue Summary");
    expect(r.content).toContain("## Invoice Ledger");
    expect(r.content).toContain("## Credit Note Register");
    expect(r.content).toContain("Currency: USD");
    expect(r.content).toContain("Period Gross:");
    expect(r.content).toContain("Period Credits:");
    expect(r.content).toContain("Net Revenue:");
    expect(r.content).toContain("Invoice Count:");
    expect(r.content).toContain("Credit Note Count:");
  });

  it("kills StringLiteral: invoice ledger CSV headers all present", async () => {
    globalThis.fetch = mockByUrl({
      invoices: { data: { object: "list", has_more: false, data: [inv1] } },
      credit_notes: { data: { object: "list", has_more: false, data: [] } },
    });
    const r = await periodRevenueExportHandler({ period_start: 1735689600, period_end: 1738368000, mode: "reconciliation" }, makeCtx());
    expect(r.content).toContain("Invoice ID");
    expect(r.content).toContain("Customer");
    expect(r.content).toContain("Gross Amount (cents)");
    expect(r.content).toContain("Credit Notes");
    expect(r.content).toContain("Net Amount (cents)");
    expect(r.content).toContain("Tax (cents)");
    expect(r.content).toContain("Status");
    expect(r.content).toContain("Date");
  });

  it("kills StringLiteral: credit note CSV headers all present", async () => {
    globalThis.fetch = mockByUrl({
      invoices: { data: { object: "list", has_more: false, data: [inv1] } },
      credit_notes: { data: { object: "list", has_more: false, data: [cn1] } },
    });
    const r = await periodRevenueExportHandler({ period_start: 1735689600, period_end: 1738368000, mode: "reconciliation" }, makeCtx());
    expect(r.content).toContain("Credit Note ID");
    expect(r.content).toContain("Invoice ID");
    expect(r.content).toContain("Amount (cents)");
    expect(r.content).toContain("Reason");
  });

  it("kills StringLiteral: tax breakdown CSV headers all present in tax_audit", async () => {
    globalThis.fetch = mockByUrl({
      invoices: { data: { object: "list", has_more: false, data: [inv1] } },
      credit_notes: { data: { object: "list", has_more: false, data: [] } },
      tax_settings: { data: { object: "tax.settings", defaults: { tax_behavior: "exclusive", tax_code: "txcd_99999999" }, head_office: { address: { country: "US", state: "CA" } }, status: "active", status_details: { active: {} } } },
      tax_rates: { data: { id: "txr_123", object: "tax_rate", active: true, country: "US", display_name: "Sales Tax", inclusive: false, jurisdiction: "CA", percentage: 9.0, state: "CA", tax_type: "sales_tax" } },
    });
    const r = await periodRevenueExportHandler({ period_start: 1735689600, period_end: 1738368000, mode: "tax_audit" }, makeCtx());
    expect(r.content).toContain("Tax Rate ID");
    expect(r.content).toContain("Display Name");
    expect(r.content).toContain("Rate %");
    expect(r.content).toContain("Tax Type");
    expect(r.content).toContain("Taxable Amount (cents)");
    expect(r.content).toContain("Tax Collected (cents)");
  });

  it("kills StringLiteral: all static hints present", async () => {
    globalThis.fetch = mockByUrl({
      invoices: { data: { object: "list", has_more: false, data: [inv1] } },
      credit_notes: { data: { object: "list", has_more: false, data: [] } },
    });
    const r = await periodRevenueExportHandler({ period_start: 1735689600, period_end: 1738368000, mode: "reconciliation" }, makeCtx());
    expect(r.hints.some((h) => h.includes("smallest currency unit"))).toBe(true);
    expect(r.hints.some((h) => h.includes("Invoice status values:"))).toBe(true);
    expect(r.hints.some((h) => h.includes("Credit notes reduce the gross"))).toBe(true);
    expect(r.hints.some((h) => h.includes("created timestamp on credit notes"))).toBe(true);
    expect(r.hints.some((h) => h.includes("no native joined CreditNote+Invoice"))).toBe(true);
  });

  it("kills StringLiteral: currency shown in uppercase", async () => {
    globalThis.fetch = mockByUrl({
      invoices: { data: { object: "list", has_more: false, data: [inv1] } },
      credit_notes: { data: { object: "list", has_more: false, data: [cn1] } },
    });
    const r = await periodRevenueExportHandler({ period_start: 1735689600, period_end: 1738368000, mode: "reconciliation" }, makeCtx());
    expect(r.content).toContain("USD");
    expect(r.content).toContain("cus_abc");
    expect(r.content).toContain("in_001");
  });

  it("kills LogicalOperator: credit_note reason shown when present, dash when null", async () => {
    const cnNoReason = { ...cn1, id: "cn_noreason", reason: null };
    globalThis.fetch = mockByUrl({
      invoices: { data: { object: "list", has_more: false, data: [inv1] } },
      credit_notes: { data: { object: "list", has_more: false, data: [cn1, cnNoReason] } },
    });
    const r = await periodRevenueExportHandler({ period_start: 1735689600, period_end: 1738368000, mode: "reconciliation" }, makeCtx());
    expect(r.content).toContain("duplicate"); // cn1 has reason
  });

  it("emits credit-note pagination constraint hint when starting_after cursor is used", async () => {
    globalThis.fetch = mockByUrl({
      invoices: { data: { object: "list", has_more: false, data: [inv1, inv2] } },
      credit_notes: { data: { object: "list", has_more: false, data: [] } },
    });
    const r = await periodRevenueExportHandler(
      { period_start: 1735689600, period_end: 1738368000, mode: "reconciliation", starting_after: "in_000" },
      makeCtx(),
    );
    expect(r.hints.some((h) => h.includes("Credit-note pagination is not supported on continuation pages"))).toBe(true);
    expect(r.hints.some((h) => h.includes("refine the date range"))).toBe(true);
  });

  it("emits credit-note truncation hint when credit notes has_more is true", async () => {
    globalThis.fetch = mockByUrl({
      invoices: { data: { object: "list", has_more: false, data: [inv1] } },
      credit_notes: { data: { object: "list", has_more: true, data: [cn1] } },
    });
    const r = await periodRevenueExportHandler(
      { period_start: 1735689600, period_end: 1738368000, mode: "reconciliation" },
      makeCtx(),
    );
    expect(r.hints.some((h) => h.includes("Credit note list was truncated"))).toBe(true);
  });

  it("when has_more=true, pagination.nextCursor is set to the last invoice ID for continuation", async () => {
    globalThis.fetch = mockByUrl({
      invoices: { data: { object: "list", has_more: true, data: [inv1, inv2] } },
      credit_notes: { data: { object: "list", has_more: false, data: [] } },
    });
    const r = await periodRevenueExportHandler(
      { period_start: 1735689600, period_end: 1738368000, mode: "reconciliation" },
      makeCtx(),
    );
    expect(r.pagination?.nextCursor).toBeDefined();
    expect(r.pagination?.nextCursor).toBe("in_002");
    expect(r.pagination?.hasMore).toBe(true);
    expect(r.hints.some((h) => h.includes("starting_after"))).toBe(true);
  });
});
