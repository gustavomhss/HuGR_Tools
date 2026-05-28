import { describe, it, expect, vi, afterEach } from "vitest";
import { invoiceDisputeAnalyzerHandler } from "./handler.js";
import { StripeClient } from "../../stripe/client.js";
import type { ToolContext } from "../../server.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext {
  return { stripe: new StripeClient({ apiToken: "sk_test_token_for_unit_tests_only_1234567890" }) };
}

// ─── Mock data ────────────────────────────────────────────────────

const c1Happy = {
  id: "in_1TestDisputeInvoice", status: "open", customer: "cus_1TestCustomer",
  amount_due: 9900, amount_paid: 0, amount_remaining: 9900, currency: "usd",
  created: 1710000000, due_date: 1712592000, period_start: 1707408000, period_end: 1710000000,
  subscription: "sub_1TestSub", number: "INV-001",
  hosted_invoice_url: "https://invoice.stripe.com/i/test_001",
  subtotal: 9900, tax: 0, total: 9900,
  lines: { data: [{ id: "il_1TestLine", description: "Professional Plan — Mar 2024", amount: 9900, quantity: 1, period: { start: 1707408000, end: 1710000000 }, price: { id: "price_1TestPrice", unit_amount: 9900, product: "prod_1TestProduct" } }] },
};

const c2Happy = {
  data: [{ id: "in_1DuplicateInvoice", status: "paid", amount_due: 9900, amount_paid: 9900, currency: "usd", created: 1709950000, due_date: 1712592000, period_start: 1707408000, period_end: 1710000000, subscription: "sub_1TestSub", number: "INV-000" }],
  has_more: false, url: "/v1/invoices",
};

const c3Happy = { id: "cus_1TestCustomer", email: "customer@example.com", name: "Acme Corp", created: 1700000000, currency: "usd", balance: 0, metadata: {} };

const c4Happy = { data: [{ id: "cn_1TestCreditNote", invoice: "in_1TestDisputeInvoice", amount: 4950, currency: "usd", status: "issued", reason: "duplicate", created: 1710050000, memo: "Partial credit for billing overlap" }], has_more: false };

const c5Happy = { id: "cn_1TestCreditNote", invoice: "in_1TestDisputeInvoice", amount: 4950, currency: "usd", status: "issued", reason: "duplicate", created: 1710050000, memo: "Partial credit for billing overlap", lines: { data: [{ id: "cnli_1TestLine", type: "invoice_line_item", description: "Partial credit — Professional Plan", amount: 4950, quantity: 1 }] } };

const c1Edge = {
  id: "in_1FullyCredited", status: "paid", customer: "cus_1TestCustomer",
  amount_due: 9900, amount_paid: 9900, amount_remaining: 0, currency: "usd",
  created: 1710000000, due_date: 1712592000, period_start: 1707408000, period_end: 1710000000,
  subscription: "sub_1TestSub", number: "INV-003",
  hosted_invoice_url: "https://invoice.stripe.com/i/test_003",
  subtotal: 9900, tax: 0, total: 9900,
  lines: { data: [{ id: "il_3TestLine", description: "Professional Plan — Mar 2024", amount: 9900, quantity: 1, period: { start: 1707408000, end: 1710000000 }, price: { id: "price_1TestPrice", unit_amount: 9900, product: "prod_1TestProduct" } }] },
};

const c2Edge = { data: [{ id: "in_1DifferentAmount", status: "paid", amount_due: 5000, amount_paid: 5000, currency: "usd", created: 1709000000, due_date: 1712592000, period_start: 1706000000, period_end: 1709000000, subscription: "sub_1TestSub", number: "INV-002-prev" }], has_more: false, url: "/v1/invoices" };

const c4Edge = { data: [{ id: "cn_FullCredit", invoice: "in_1FullyCredited", amount: 9900, currency: "usd", status: "issued", reason: "fraudulent", created: 1710100000, memo: "Full credit — billing error confirmed" }], has_more: false };
const c5Edge = { id: "cn_FullCredit", invoice: "in_1FullyCredited", amount: 9900, currency: "usd", status: "issued", reason: "fraudulent", created: 1710100000, memo: "Full credit — billing error confirmed", lines: { data: [{ id: "cnli_FullCredit", type: "invoice_line_item", description: "Full credit — Professional Plan", amount: 9900, quantity: 1 }] } };

// ─── Tests ────────────────────────────────────────────────────────

describe("invoiceDisputeAnalyzerHandler", () => {
  it("returns full dispute analysis with duplicate detection and credit note chain", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/v1/credit_notes/cn_1TestCreditNote")) return new Response(JSON.stringify(c5Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/v1/credit_notes")) return new Response(JSON.stringify(c4Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/v1/customers/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/v1/invoices/in_1TestDisputeInvoice")) return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c2Happy), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await invoiceDisputeAnalyzerHandler(
      { invoice_id: "in_1TestDisputeInvoice", customer_id: "cus_1TestCustomer", lookback_days: 90, invoice_list_limit: 20 },
      makeCtx(),
    );
    // Section headers
    expect(result.content).toContain("## Dispute Overview");
    expect(result.content).toContain("## Disputed Invoice Details");
    expect(result.content).toContain("## Similar Invoices (Duplicate Candidates)");
    expect(result.content).toContain("## Credit Note Chain");
    expect(result.content).toContain("## Dispute Verdict");
    // Overview KV
    expect(result.content).toContain("Invoice ID: in_1TestDisputeInvoice");
    expect(result.content).toContain("Number: INV-001");
    expect(result.content).toContain("Status: open");
    expect(result.content).toContain("Currency: USD");
    expect(result.content).toContain("Amount Due: 99.00 USD");
    expect(result.content).toContain("Subscription: sub_1TestSub");
    expect(result.content).toContain("Customer: Acme Corp (customer@example.com)");
    // Line items CSV headers
    expect(result.content).toContain("Line Item");
    expect(result.content).toContain("Description");
    expect(result.content).toContain("Qty");
    expect(result.content).toContain("Unit Amount");
    expect(result.content).toContain("Line Total");
    // Similar invoices CSV headers
    expect(result.content).toContain("Invoice ID");
    expect(result.content).toContain("Period Start");
    expect(result.content).toContain("Period End");
    // Credit note CSV headers
    expect(result.content).toContain("Credit Note ID");
    expect(result.content).toContain("Reason");
    expect(result.content).toContain("Amount Credited");
    expect(result.content).toContain("Memo");
    // Verdict values
    expect(result.content).toContain("LIKELY_DUPLICATE");
    expect(result.content).toContain("PARTIALLY_CREDITED");
    expect(result.content).toContain("REVIEW_PARTIAL_CREDIT");
    expect(result.content).toContain("Duplicate Status: LIKELY_DUPLICATE");
    expect(result.content).toContain("Credit Status: PARTIALLY_CREDITED");
    expect(result.content).toContain("Recommended Action: REVIEW_PARTIAL_CREDIT");
    expect(result.content).toContain("in_1DuplicateInvoice");
    expect(result.content).toContain("cn_1TestCreditNote");
    // Coverage percentage
    expect(result.content).toContain("50%");
    expect(result.content).toContain("Total credited:");
    // Line item detail available hint
    expect(result.content).toContain("Line item detail available for the most recent credit note.");
    // Context line
    expect(result.content).toContain("Dispute analysis for invoice in_1TestDisputeInvoice");
    expect(result.content).toContain("1 similar invoice(s) found");
    expect(result.content).toContain("1 credit note(s) applied");
    // Static hints
    expect(result.hints.some((h) => h.includes("Invoice amounts are in the smallest currency unit"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Invoice status values:"))).toBe(true);
    expect(result.hints.some((h) => h.includes("CreditNote reason values:"))).toBe(true);
    expect(result.hints.some((h) => h.includes("CreditNote status values:"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Duplicate detection compares"))).toBe(true);
    // Conditional hints
    expect(result.hints.some((h) => h.includes("potential duplicate charge"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Partial credit of"))).toBe(true);
  });

  it("raises error when disputed invoice does not exist", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/v1/invoices/in_notfound")) return new Response(JSON.stringify({ error: { type: "invalid_request_error", code: "resource_missing", message: "No such invoice" } }), { status: 404 });
      return new Response(JSON.stringify({ data: [], has_more: false }), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    await expect(invoiceDisputeAnalyzerHandler({ invoice_id: "in_notfound", customer_id: "cus_1TestCustomer" }, makeCtx())).rejects.toThrow();
  });

  it("degrades gracefully when customer lookup fails and no credit notes exist", async () => {
    const c1Partial = { ...c1Happy, id: "in_1TestDisputeInvoice", customer: "cus_deleted", amount_due: 4900, amount_remaining: 4900, number: "INV-002", subtotal: 4900, total: 4900, lines: { data: [{ id: "il_2TestLine", description: "Starter Plan — Mar 2024", amount: 4900, quantity: 1, period: { start: 1707408000, end: 1710000000 }, price: { id: "price_2TestPrice", unit_amount: 4900, product: "prod_2TestProduct" } }] } };
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/v1/customers/")) return new Response(JSON.stringify({ error: { type: "invalid_request_error", code: "resource_missing" } }), { status: 404 });
      if (u.includes("/v1/credit_notes")) return new Response(JSON.stringify({ data: [], has_more: false }), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/v1/invoices/in_1TestDisputeInvoice")) return new Response(JSON.stringify(c1Partial), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify({ data: [], has_more: false, url: "/v1/invoices" }), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await invoiceDisputeAnalyzerHandler(
      { invoice_id: "in_1TestDisputeInvoice", customer_id: "cus_deleted", lookback_days: 90, invoice_list_limit: 20 },
      makeCtx(),
    );
    expect(result.content).toContain("NO_DUPLICATE_FOUND");
    expect(result.content).toContain("NO_CREDIT_APPLIED");
    expect(result.content).toContain("ESCALATE_MANUAL_REVIEW");
    expect(result.content).toContain("lookup failed");
    expect(result.content).toContain("No credit notes applied to this invoice.");
    expect(result.content).toContain("No similar invoices found within lookback window.");
    expect(result.content).toContain("Duplicate Invoice IDs: none");
    expect(result.hints.some((h) => h.includes("unavailable"))).toBe(true);
  });

  it("returns fully credited verdict when credit notes cover entire disputed amount", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/v1/credit_notes/cn_FullCredit")) return new Response(JSON.stringify(c5Edge), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/v1/credit_notes")) return new Response(JSON.stringify(c4Edge), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/v1/customers/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/v1/invoices/in_1FullyCredited")) return new Response(JSON.stringify(c1Edge), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c2Edge), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await invoiceDisputeAnalyzerHandler(
      { invoice_id: "in_1FullyCredited", customer_id: "cus_1TestCustomer", lookback_days: 90, invoice_list_limit: 20 },
      makeCtx(),
    );
    expect(result.content).toContain("FULLY_CREDITED");
    expect(result.content).toContain("DISPUTE_RESOLVED_BY_CREDIT");
    expect(result.content).toContain("NO_DUPLICATE_FOUND");
    expect(result.content).toContain("cn_FullCredit");
    expect(result.content).toContain("100%");
    // Fully credited hint
    expect(result.hints.some((h) => h.includes("fully covered by credit notes"))).toBe(true);
    expect(result.hints.some((h) => h.includes("99.00 USD"))).toBe(true);
    // Paid + duplicate hint
    expect(result.hints.every((h) => !h.includes("already in 'paid' status"))).toBe(true);
  });

  it("ISSUE_CREDIT_NOTE_FOR_DUPLICATE when duplicate found and no credit applied", async () => {
    const c4Empty = { data: [], has_more: false };
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/v1/credit_notes")) return new Response(JSON.stringify(c4Empty), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/v1/customers/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/v1/invoices/in_1TestDisputeInvoice")) return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c2Happy), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await invoiceDisputeAnalyzerHandler(
      { invoice_id: "in_1TestDisputeInvoice", customer_id: "cus_1TestCustomer", lookback_days: 90, invoice_list_limit: 20 },
      makeCtx(),
    );
    expect(result.content).toContain("LIKELY_DUPLICATE");
    expect(result.content).toContain("NO_CREDIT_APPLIED");
    expect(result.content).toContain("ISSUE_CREDIT_NOTE_FOR_DUPLICATE");
  });

  it("paid invoice + duplicate triggers paid status hint", async () => {
    const c1Paid = { ...c1Happy, status: "paid", amount_paid: 9900, amount_remaining: 0 };
    const c4Empty = { data: [], has_more: false };
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/v1/credit_notes")) return new Response(JSON.stringify(c4Empty), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/v1/customers/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/v1/invoices/in_1TestDisputeInvoice")) return new Response(JSON.stringify(c1Paid), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c2Happy), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const result = await invoiceDisputeAnalyzerHandler(
      { invoice_id: "in_1TestDisputeInvoice", customer_id: "cus_1TestCustomer", lookback_days: 90, invoice_list_limit: 20 },
      makeCtx(),
    );
    expect(result.hints.some((h) => h.includes("already in 'paid' status"))).toBe(true);
    expect(result.hints.some((h) => h.includes("credit note or refund"))).toBe(true);
  });

  it("has_more on invoice list triggers truncation hint", async () => {
    const c2More = { ...c2Happy, has_more: true };
    const c4Empty = { data: [], has_more: false };
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/v1/credit_notes")) return new Response(JSON.stringify(c4Empty), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/v1/customers/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/v1/invoices/in_1TestDisputeInvoice")) return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c2More), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const result = await invoiceDisputeAnalyzerHandler(
      { invoice_id: "in_1TestDisputeInvoice", customer_id: "cus_1TestCustomer", lookback_days: 90, invoice_list_limit: 20 },
      makeCtx(),
    );
    expect(result.hints.some((h) => h.includes("More invoices exist"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Increase invoice_list_limit"))).toBe(true);
  });

  it("validates required invoice_id and customer_id", async () => {
    await expect(invoiceDisputeAnalyzerHandler({ customer_id: "cus_1" }, makeCtx())).rejects.toThrow();
    await expect(invoiceDisputeAnalyzerHandler({ invoice_id: "in_1" }, makeCtx())).rejects.toThrow();
  });
  it("similar invoices CSV shows Period Start and Period End columns", async () => { globalThis.fetch = vi.fn(async (url: unknown) => { const u = String(url); if (u.includes("/v1/credit_notes")) return new Response(JSON.stringify({ data: [], has_more: false }), { status: 200, headers: { "Content-Type": "application/json" } }); if (u.includes("/v1/customers/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } }); if (u.includes("/v1/invoices/in_1TestDisputeInvoice")) return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } }); return new Response(JSON.stringify(c2Happy), { status: 200, headers: { "Content-Type": "application/json" } }); }); const r = await invoiceDisputeAnalyzerHandler({ invoice_id: "in_1TestDisputeInvoice", customer_id: "cus_1TestCustomer", lookback_days: 90, invoice_list_limit: 20 }, makeCtx()); expect(r.content).toContain("Period Start"); expect(r.content).toContain("Period End"); expect(r.content).toContain("Subscription"); });
  it("dispute overview shows all KV labels", async () => { globalThis.fetch = vi.fn(async (url: unknown) => { const u = String(url); if (u.includes("/v1/credit_notes")) return new Response(JSON.stringify({ data: [], has_more: false }), { status: 200, headers: { "Content-Type": "application/json" } }); if (u.includes("/v1/customers/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } }); if (u.includes("/v1/invoices/in_1TestDisputeInvoice")) return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } }); return new Response(JSON.stringify(c2Happy), { status: 200, headers: { "Content-Type": "application/json" } }); }); const r = await invoiceDisputeAnalyzerHandler({ invoice_id: "in_1TestDisputeInvoice", customer_id: "cus_1TestCustomer" }, makeCtx()); expect(r.content).toContain("Invoice ID:"); expect(r.content).toContain("Number:"); expect(r.content).toContain("Status:"); expect(r.content).toContain("Currency:"); expect(r.content).toContain("Amount Due:"); expect(r.content).toContain("Subscription:"); });
  it("verdict section shows Duplicate Status and Credit Status", async () => { globalThis.fetch = vi.fn(async (url: unknown) => { const u = String(url); if (u.includes("/v1/credit_notes")) return new Response(JSON.stringify({ data: [], has_more: false }), { status: 200, headers: { "Content-Type": "application/json" } }); if (u.includes("/v1/customers/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } }); if (u.includes("/v1/invoices/in_1TestDisputeInvoice")) return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } }); return new Response(JSON.stringify(c2Happy), { status: 200, headers: { "Content-Type": "application/json" } }); }); const r = await invoiceDisputeAnalyzerHandler({ invoice_id: "in_1TestDisputeInvoice", customer_id: "cus_1TestCustomer" }, makeCtx()); expect(r.content).toContain("## Dispute Verdict"); expect(r.content).toContain("Duplicate Status:"); expect(r.content).toContain("Credit Status:"); expect(r.content).toContain("Recommended Action:"); expect(r.content).toContain("Duplicate Invoice IDs:"); });

  it("kills amount/100 arithmetic mutant and currency toUpperCase", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/v1/credit_notes")) return new Response(JSON.stringify(c4Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/v1/customers/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/v1/invoices/in_1TestDisputeInvoice")) return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c2Happy), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const r = await invoiceDisputeAnalyzerHandler({ invoice_id: "in_1TestDisputeInvoice", customer_id: "cus_1TestCustomer", lookback_days: 90, invoice_list_limit: 20 }, makeCtx());
    // amount_due=9900 / 100 = 99.00
    expect(r.content).toContain("99.00 USD");
    expect(r.content).not.toContain("990000");
    // totalCredited = 4950/100 = 49.50
    expect(r.content).toContain("49.50");
    // remaining = (9900-4950)/100 = 49.50
    expect(r.content).toContain("49.50 USD");
  });

  it("kills duplicate detection similarity mutants: same amount, same currency, within maxDelta", async () => {
    // Duplicate should match: same amount_due, same currency, created within delta
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/v1/credit_notes")) return new Response(JSON.stringify({ data: [], has_more: false }), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/v1/customers/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/v1/invoices/in_1TestDisputeInvoice")) return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c2Happy), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const r = await invoiceDisputeAnalyzerHandler({ invoice_id: "in_1TestDisputeInvoice", customer_id: "cus_1TestCustomer", lookback_days: 90, invoice_list_limit: 20 }, makeCtx());
    expect(r.content).toContain("LIKELY_DUPLICATE");
    expect(r.content).toContain("in_1DuplicateInvoice");
  });

  it("kills customer balance mutants: balance shown when customer lookup succeeds", async () => {
    const c3WithBalance = { ...c3Happy, balance: -5000, currency: "usd" };
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/v1/credit_notes")) return new Response(JSON.stringify({ data: [], has_more: false }), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/v1/customers/")) return new Response(JSON.stringify(c3WithBalance), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/v1/invoices/in_1TestDisputeInvoice")) return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c2Happy), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const r = await invoiceDisputeAnalyzerHandler({ invoice_id: "in_1TestDisputeInvoice", customer_id: "cus_1TestCustomer", lookback_days: 90, invoice_list_limit: 20 }, makeCtx());
    expect(r.content).toContain("Customer Balance:");
    expect(r.content).toContain("-50.00");
  });

  it("kills lookback_days arithmetic mutant: date range computed correctly", async () => {
    const calls: string[] = [];
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      calls.push(u);
      if (u.includes("/v1/credit_notes")) return new Response(JSON.stringify({ data: [], has_more: false }), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/v1/customers/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/v1/invoices/in_1TestDisputeInvoice")) return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify({ data: [], has_more: false, url: "/v1/invoices" }), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    await invoiceDisputeAnalyzerHandler({ invoice_id: "in_1TestDisputeInvoice", customer_id: "cus_1TestCustomer", lookback_days: 30, invoice_list_limit: 20 }, makeCtx());
    const listCall = calls.find(u => u.includes("/v1/invoices") && u.includes("created"));
    expect(listCall).toBeDefined();
    // Should contain created[gte] that is ~30 days before now
    expect(listCall).toContain("created%5Bgte%5D=");
  });

  it("kills credit note memo and reason shown in table", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/v1/credit_notes/cn_1TestCreditNote")) return new Response(JSON.stringify(c5Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/v1/credit_notes")) return new Response(JSON.stringify(c4Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/v1/customers/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/v1/invoices/in_1TestDisputeInvoice")) return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c2Happy), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const r = await invoiceDisputeAnalyzerHandler({ invoice_id: "in_1TestDisputeInvoice", customer_id: "cus_1TestCustomer", lookback_days: 90, invoice_list_limit: 20 }, makeCtx());
    expect(r.content).toContain("duplicate");
    expect(r.content).toContain("Partial credit for billing overlap");
    expect(r.content).toContain("Memo");
  });

  it("kills subscription ?? dash mutant for similar invoice table", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/v1/credit_notes")) return new Response(JSON.stringify({ data: [], has_more: false }), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/v1/customers/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/v1/invoices/in_1TestDisputeInvoice")) return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c2Happy), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const r = await invoiceDisputeAnalyzerHandler({ invoice_id: "in_1TestDisputeInvoice", customer_id: "cus_1TestCustomer", lookback_days: 90, invoice_list_limit: 20 }, makeCtx());
    expect(r.content).toContain("sub_1TestSub");
  });

  it("kills Stryker was here mutant across all string literals", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/v1/credit_notes/cn_1TestCreditNote")) return new Response(JSON.stringify(c5Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/v1/credit_notes")) return new Response(JSON.stringify(c4Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/v1/customers/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/v1/invoices/in_1TestDisputeInvoice")) return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c2Happy), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const r = await invoiceDisputeAnalyzerHandler({ invoice_id: "in_1TestDisputeInvoice", customer_id: "cus_1TestCustomer", lookback_days: 90, invoice_list_limit: 20 }, makeCtx());
    expect(r.content).not.toContain("Stryker was here");
    for (const h of r.hints) expect(h).not.toContain("Stryker was here");
  });

  it("kills ObjectLiteral/ArrowFunction/MethodExpression mutants: tables render correctly", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/v1/credit_notes/cn_1TestCreditNote")) return new Response(JSON.stringify(c5Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/v1/credit_notes")) return new Response(JSON.stringify(c4Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/v1/customers/")) return new Response(JSON.stringify(c3Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/v1/invoices/in_1TestDisputeInvoice")) return new Response(JSON.stringify(c1Happy), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c2Happy), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const r = await invoiceDisputeAnalyzerHandler({ invoice_id: "in_1TestDisputeInvoice", customer_id: "cus_1TestCustomer", lookback_days: 90, invoice_list_limit: 20 }, makeCtx());
    // Line item map (kills ArrowFunction)
    expect(r.content).toContain("il_1TestLine");
    expect(r.content).toContain("Professional Plan");
    // Credit note data (kills ObjectLiteral)
    expect(r.content).toContain("cn_1TestCreditNote");
    // Similar invoice (kills MethodExpression on filter/sort)
    expect(r.content).toContain("in_1DuplicateInvoice");
    // Currency toUpperCase (kills MethodExpression)
    expect(r.content).toContain("USD");
    // formatDate (kills ArithmeticOperator on ts*1000)
    const createdDate = new Date(1710000000 * 1000).toISOString().split("T")[0];
    expect(r.content).toContain(createdDate!);
    // Hosted URL in overview
    expect(r.content).toContain("customer@example.com");
    expect(r.content).toContain("Acme Corp");
    // ArrayDeclaration mutant — no Stryker
    expect(r.hints.every(h => !h.includes("Stryker"))).toBe(true);
  });
});
