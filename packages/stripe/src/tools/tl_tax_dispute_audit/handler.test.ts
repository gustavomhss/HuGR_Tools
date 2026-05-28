import { describe, it, expect, vi, afterEach } from "vitest";
import { taxDisputeAuditHandler } from "./handler.js";
import { StripeClient } from "../../stripe/client.js";
import type { ToolContext } from "../../server.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function mockApiResponse(data: unknown) {
  return vi.fn(async () => {
    return new Response(JSON.stringify(data), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
}

function mockMultiUrl(responses: {
  invoice: unknown;
  taxTransaction: unknown;
  taxLineItems: unknown;
  customer: unknown;
  taxIds: unknown;
}) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("line_items")) {
      return new Response(JSON.stringify(responses.taxLineItems), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("/v1/tax/transactions/")) {
      return new Response(JSON.stringify(responses.taxTransaction), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("tax_ids")) {
      return new Response(JSON.stringify(responses.taxIds), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("/v1/customers/")) {
      return new Response(JSON.stringify(responses.customer), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("/v1/invoices/")) {
      return new Response(JSON.stringify(responses.invoice), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response("Not Found", { status: 404 });
  });
}

function makeCtx(): ToolContext {
  return { stripe: new StripeClient({ apiToken: "sk_test_token_for_unit_tests_only_1234567890" }) };
}

// ─── Tests ───────────────────────────────────────────────────────

describe("taxDisputeAuditHandler", () => {
  it("returns complete dispute audit package with reverse-charge eligibility confirmed", async () => {
    globalThis.fetch = mockMultiUrl({
      invoice: {
        id: "in_1TestAAA",
        status: "paid",
        customer: "cus_TestAAA",
        amount_due: 119000,
        amount_paid: 119000,
        total: 119000,
        tax: 19000,
        currency: "eur",
        total_tax_amounts: [{ amount: 19000, inclusive: false, tax_rate: "txr_TestAAA" }],
        automatic_tax: { enabled: true, status: "complete" },
        created: 1700000000,
        due_date: 1702592000,
        subscription: "sub_TestAAA",
      },
      taxTransaction: {
        id: "tax_TestAAA",
        currency: "eur",
        customer: "cus_TestAAA",
        reference: "in_1TestAAA",
        tax_date: 1700000000,
        type: "transaction",
        reversal: null,
        amount_total: 119000,
      },
      taxLineItems: {
        data: [
          {
            id: "tax_li_TestAAA",
            amount: 100000,
            amount_tax: 19000,
            description: "Enterprise Software License",
            quantity: 1,
            reference: "li_TestAAA",
            tax_behavior: "exclusive",
            tax_code: "txcd_10103001",
            type: "transaction",
          },
        ],
        has_more: false,
      },
      customer: {
        id: "cus_TestAAA",
        name: "Acme GmbH",
        email: "finance@acme.de",
        tax_exempt: "reverse_charge",
        currency: "eur",
        created: 1680000000,
      },
      taxIds: {
        data: [
          {
            id: "txi_TestAAA",
            type: "eu_vat",
            value: "DE123456789",
            country: "DE",
            created: 1685000000,
            verification: { status: "verified", verified_address: null, verified_name: "ACME GMBH" },
          },
        ],
        has_more: false,
      },
    });

    const result = await taxDisputeAuditHandler(
      { invoice_id: "in_1TestAAA", tax_transaction_id: "tax_TestAAA" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("in_1TestAAA");
    expect(result.content).toContain("Acme GmbH");
    expect(result.content).toContain("Enterprise Software License");
    expect(result.content).toContain("Reverse Charge Assessment");
    expect(result.content).toContain("Eligible: Yes");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.content).not.toContain("Stryker was here");
    // CSV headers
    expect(result.content).toContain("Description");
    expect(result.content).toContain("Amount");
    expect(result.content).toContain("Tax Amount");
    expect(result.content).toContain("Tax Code");
    // Section headers
    expect(result.content).toContain("Tax Line Items");
    // Static hints content
    expect(result.hints.some((h) => h.includes("Invoice status values"))).toBe(true);
    expect(result.hints.some((h) => h.includes("draft"))).toBe(true);

    expect(result.hints.some((h) => h.includes("reverse-charge"))).toBe(true);

  });

  it("raises error when invoice is not found", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({ error: { code: "resource_missing", param: "invoice" } }),
        { status: 404 },
      );
    });

    await expect(
      taxDisputeAuditHandler(
        { invoice_id: "in_doesNotExist", tax_transaction_id: "tax_TestAAA" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("degrades gracefully when tax line items and customer tax IDs are unavailable", async () => {
    let callCount = 0;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      callCount++;
      if (url.includes("line_items")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      if (url.includes("/v1/tax/transactions/")) {
        return new Response(
          JSON.stringify({
            id: "tax_TestBBB",
            currency: "usd",
            customer: "cus_TestBBB",
            reference: "in_1TestBBB",
            tax_date: 1700000001,
            type: "transaction",
            reversal: null,
            amount_total: 50000,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("tax_ids")) {
        return new Response(JSON.stringify({ data: [], has_more: false }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/v1/customers/")) {
        return new Response(
          JSON.stringify({
            id: "cus_TestBBB",
            name: "Beta Corp",
            email: "ar@betacorp.com",
            tax_exempt: "none",
            currency: "usd",
            created: 1690000001,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/v1/invoices/")) {
        return new Response(
          JSON.stringify({
            id: "in_1TestBBB",
            status: "open",
            customer: "cus_TestBBB",
            amount_due: 50000,
            amount_paid: 0,
            total: 50000,
            tax: 5000,
            currency: "usd",
            total_tax_amounts: [{ amount: 5000, inclusive: false, tax_rate: "txr_TestBBB" }],
            automatic_tax: { enabled: true, status: "complete" },
            created: 1700000001,
            due_date: null,
            subscription: null,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await taxDisputeAuditHandler(
      { invoice_id: "in_1TestBBB", tax_transaction_id: "tax_TestBBB" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Beta Corp");
    expect(result.content).toContain("in_1TestBBB");
    expect(result.content).toContain("No tax line items available.");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("line items"))).toBe(true);
    expect(result.hints.some((h) => h.includes("VAT ID"))).toBe(true);
    expect(callCount).toBeGreaterThan(0);
  });

  it("filters VAT IDs registered after invoice date from reverse-charge assessment", async () => {
    globalThis.fetch = mockMultiUrl({
      invoice: {
        id: "in_1TestCCC",
        status: "paid",
        customer: "cus_TestCCC",
        amount_due: 238000,
        amount_paid: 238000,
        total: 238000,
        tax: 38000,
        currency: "eur",
        total_tax_amounts: [{ amount: 38000, inclusive: false, tax_rate: "txr_TestCCC" }],
        automatic_tax: { enabled: true, status: "complete" },
        created: 1700000000,
        due_date: 1702592000,
        subscription: "sub_TestCCC",
      },
      taxTransaction: {
        id: "tax_TestCCC",
        currency: "eur",
        customer: "cus_TestCCC",
        reference: "in_1TestCCC",
        tax_date: 1700000000,
        type: "transaction",
        reversal: null,
        amount_total: 238000,
      },
      taxLineItems: {
        data: [
          {
            id: "tax_li_TestCCC",
            amount: 200000,
            amount_tax: 38000,
            description: "Annual License",
            quantity: 1,
            reference: "li_TestCCC",
            tax_behavior: "exclusive",
            tax_code: "txcd_10103001",
            type: "transaction",
          },
        ],
        has_more: false,
      },
      customer: {
        id: "cus_TestCCC",
        name: "Gamma SA",
        email: "finance@gammasa.es",
        tax_exempt: "reverse_charge",
        currency: "eur",
        created: 1670000000,
      },
      taxIds: {
        data: [
          {
            id: "txi_oldVAT",
            type: "eu_vat",
            value: "ES12345678A",
            country: "ES",
            created: 1690000000,
            verification: { status: "verified", verified_address: null, verified_name: "GAMMA SA" },
          },
          {
            id: "txi_newVAT",
            type: "eu_vat",
            value: "ES99999999Z",
            country: "ES",
            created: 1710000000,
            verification: { status: "pending", verified_address: null, verified_name: null },
          },
        ],
        has_more: false,
      },
    });

    const result = await taxDisputeAuditHandler(
      { invoice_id: "in_1TestCCC", tax_transaction_id: "tax_TestCCC" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Gamma SA");
    expect(result.content).toContain("ES12345678A");
    expect(result.content).toContain("Eligible: Yes");
    // Only pre-invoice VAT ID appears in the VAT ID History table
    expect(result.content).not.toContain("ES99999999Z");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("reverse-charge"))).toBe(true);

  });

  it("kills string literal mutants: KV labels, section headers, and format strings in happy path", async () => {
    globalThis.fetch = mockMultiUrl({
      invoice: {
        id: "in_1TestAAA", status: "paid", customer: "cus_TestAAA",
        amount_due: 119000, amount_paid: 119000, total: 119000, tax: 19000,
        currency: "eur", total_tax_amounts: [{ amount: 19000, inclusive: false, tax_rate: "txr_TestAAA" }],
        automatic_tax: { enabled: true, status: "complete" },
        created: 1700000000, due_date: 1702592000, subscription: "sub_TestAAA",
      },
      taxTransaction: {
        id: "tax_TestAAA", currency: "eur", customer: "cus_TestAAA",
        reference: "in_1TestAAA", tax_date: 1700000000, type: "transaction",
        reversal: null, amount_total: 119000,
      },
      taxLineItems: {
        data: [{
          id: "tax_li_TestAAA", amount: 100000, amount_tax: 19000,
          description: "Enterprise Software License", quantity: 1,
          reference: "li_TestAAA", tax_behavior: "exclusive", tax_code: "txcd_10103001", type: "transaction",
        }],
        has_more: false,
      },
      customer: {
        id: "cus_TestAAA", name: "Acme GmbH", email: "finance@acme.de",
        tax_exempt: "reverse_charge", currency: "eur", created: 1680000000,
      },
      taxIds: {
        data: [{
          id: "txi_TestAAA", type: "eu_vat", value: "DE123456789", country: "DE",
          created: 1685000000,
          verification: { status: "verified", verified_address: null, verified_name: "ACME GMBH" },
        }],
        has_more: false,
      },
    });

    const result = await taxDisputeAuditHandler(
      { invoice_id: "in_1TestAAA", tax_transaction_id: "tax_TestAAA" },
      makeCtx(),
    );
    // KV labels from buildInvoiceSummaryKV
    expect(result.content).toContain("Invoice ID:");
    expect(result.content).toContain("Status: paid");
    expect(result.content).toContain("Currency: EUR");
    expect(result.content).toContain("Tax Amount:");
    expect(result.content).toContain("Amount Due:");
    expect(result.content).toContain("Amount Paid:");
    expect(result.content).toContain("Automatic Tax Enabled: Yes");
    expect(result.content).toContain("Automatic Tax Status: complete");
    expect(result.content).toContain("Subscription: sub_TestAAA");
    // KV labels from buildTaxTransactionKV
    expect(result.content).toContain("Transaction ID: tax_TestAAA");
    expect(result.content).toContain("Type: transaction");
    expect(result.content).toContain("Reference: in_1TestAAA");
    expect(result.content).toContain("Is Reversed: No");
    // Tax Line Items CSV headers
    expect(result.content).toContain("Tax Behavior");
    expect(result.content).toContain("Reference");
    // buildCustomerProfileKV
    expect(result.content).toContain("Customer ID: cus_TestAAA");
    expect(result.content).toContain("Email: finance@acme.de");
    expect(result.content).toContain("Tax Status: Reverse Charge");
    // VAT ID History headers
    expect(result.content).toContain("Value");
    expect(result.content).toContain("Country");
    expect(result.content).toContain("Registered At");
    expect(result.content).toContain("Verification Status");
    // Reverse Charge KV
    expect(result.content).toContain("Customer Tax Exempt Status: reverse_charge");
    expect(result.content).toContain("VAT IDs at Invoice Time: 1");
    expect(result.content).toContain("Active Verified VAT ID:");
    // Section headers
    expect(result.content).toContain("## Invoice Tax Summary");
    expect(result.content).toContain("## Tax Transaction Details");
    expect(result.content).toContain("## Customer Profile");
    expect(result.content).toContain("## VAT ID History at Invoice Time");
    // Static hint strings
    expect(result.hints.some((h: string) => h.includes("Tax transaction type values: transaction=original charge event, reversal=corrective credit event"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("Customer tax_exempt values: none=standard taxable"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("VAT ID verification.status values:"))).toBe(true);
    // Conditional hint: reverse-charge eligible
    expect(result.hints.some((h: string) => h.includes("Customer qualifies for reverse-charge"))).toBe(true);
  });

  it("validates both required params", async () => {
    await expect(taxDisputeAuditHandler({ invoice_id: "in_1" }, makeCtx())).rejects.toThrow();
    await expect(taxDisputeAuditHandler({ tax_transaction_id: "tax_1" }, makeCtx())).rejects.toThrow();
  });

  it("cross-entity mismatch triggers audit warning hint", async () => {
    globalThis.fetch = mockMultiUrl({
      invoice: {
        id: "in_mismatch", status: "paid", customer: "cus_A",
        amount_due: 10000, amount_paid: 10000, total: 10000, tax: 1000,
        currency: "usd", total_tax_amounts: [],
        automatic_tax: { enabled: true, status: "complete" },
        created: 1700000000, due_date: null, subscription: null,
      },
      taxTransaction: {
        id: "tax_mismatch", currency: "usd", customer: "cus_DIFFERENT",
        reference: "in_DIFFERENT", tax_date: 1700000000, type: "transaction",
        reversal: null, amount_total: 10000,
      },
      taxLineItems: { data: [], has_more: false },
      customer: {
        id: "cus_A", name: "Customer A", email: "a@a.com",
        tax_exempt: "none", currency: "usd", created: 1690000000,
      },
      taxIds: { data: [], has_more: false },
    });
    const r = await taxDisputeAuditHandler(
      { invoice_id: "in_mismatch", tax_transaction_id: "tax_mismatch" },
      makeCtx(),
    );
    expect(r.hints.some((h: string) => h.includes("Audit warnings detected"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("cross-entity consistency"))).toBe(true);
  });

  it("tax exempt label 'exempt' produces Tax Exempt label", async () => {
    globalThis.fetch = mockMultiUrl({
      invoice: {
        id: "in_ex", status: "paid", customer: "cus_ex",
        amount_due: 10000, amount_paid: 10000, total: 10000, tax: 0,
        currency: "usd", total_tax_amounts: [],
        automatic_tax: { enabled: true, status: "complete" },
        created: 1700000000, due_date: null, subscription: null,
      },
      taxTransaction: {
        id: "tax_ex", currency: "usd", customer: "cus_ex",
        reference: "in_ex", tax_date: 1700000000, type: "transaction",
        reversal: null, amount_total: 10000,
      },
      taxLineItems: { data: [], has_more: false },
      customer: {
        id: "cus_ex", name: "Exempt Corp", email: "e@e.com",
        tax_exempt: "exempt", currency: "usd", created: 1690000000,
      },
      taxIds: { data: [], has_more: false },
    });
    const r = await taxDisputeAuditHandler(
      { invoice_id: "in_ex", tax_transaction_id: "tax_ex" },
      makeCtx(),
    );
    expect(r.content).toContain("Tax Status: Tax Exempt");
  });

  it("taxPct computed correctly", async () => {
    globalThis.fetch = mockMultiUrl({
      invoice: {
        id: "in_pct", status: "paid", customer: "cus_pct",
        amount_due: 119000, amount_paid: 119000, total: 119000, tax: 19000,
        currency: "eur", total_tax_amounts: [],
        automatic_tax: { enabled: true, status: "complete" },
        created: 1700000000, due_date: null, subscription: null,
      },
      taxTransaction: {
        id: "tax_pct", currency: "eur", customer: "cus_pct",
        reference: "in_pct", tax_date: 1700000000, type: "transaction",
        reversal: null, amount_total: 119000,
      },
      taxLineItems: { data: [], has_more: false },
      customer: {
        id: "cus_pct", name: "Tax Corp", email: "t@t.com",
        tax_exempt: "none", currency: "eur", created: 1690000000,
      },
      taxIds: { data: [], has_more: false },
    });
    const r = await taxDisputeAuditHandler(
      { invoice_id: "in_pct", tax_transaction_id: "tax_pct" },
      makeCtx(),
    );
    // taxPct = (19000/119000)*100 = 15.97%
    expect(r.content).toContain("15.97%");
    // formatAmount: EUR 190.00
    expect(r.content).toContain("EUR 190.00");
    // Context line: disputed tax
    expect(r.content).toContain("disputed tax: EUR 190.00");
  });

  it("VAT IDs registered after invoice excluded from assessment table", async () => {
    globalThis.fetch = mockMultiUrl({
      invoice: {
        id: "in_vat", status: "paid", customer: "cus_vat",
        amount_due: 100000, amount_paid: 100000, total: 100000, tax: 10000,
        currency: "eur", total_tax_amounts: [],
        automatic_tax: { enabled: true, status: "complete" },
        created: 1700000000, due_date: null, subscription: null,
      },
      taxTransaction: {
        id: "tax_vat", currency: "eur", customer: "cus_vat",
        reference: "in_vat", tax_date: 1700000000, type: "transaction",
        reversal: null, amount_total: 100000,
      },
      taxLineItems: { data: [], has_more: false },
      customer: {
        id: "cus_vat", name: "V Corp", email: "v@v.com",
        tax_exempt: "reverse_charge", currency: "eur", created: 1680000000,
      },
      taxIds: {
        data: [
          { id: "txi_before", type: "eu_vat", value: "DE111111111", country: "DE", created: 1690000000, verification: { status: "verified", verified_address: null, verified_name: "V" } },
          { id: "txi_after", type: "eu_vat", value: "DE999999999", country: "DE", created: 1710000000, verification: { status: "pending", verified_address: null, verified_name: null } },
        ],
        has_more: false,
      },
    });
    const r = await taxDisputeAuditHandler(
      { invoice_id: "in_vat", tax_transaction_id: "tax_vat" },
      makeCtx(),
    );
    // Only pre-invoice VAT ID in the table
    expect(r.content).toContain("DE111111111");
    expect(r.content).not.toContain("DE999999999");
    expect(r.content).toContain("VAT IDs at Invoice Time: 1");
    expect(r.content).toContain("VAT IDs Registered After Invoice: 1");
    expect(r.content).toContain("Active Verified VAT ID: eu_vat DE111111111 (DE)");
    expect(r.content).toContain("Eligible: Yes");
  });

  it("customer fetch failure throws noDataError", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/invoices/")) return new Response(JSON.stringify({ id: "in_x", status: "paid", customer: "cus_x", amount_due: 100, amount_paid: 100, total: 100, tax: 10, currency: "usd", total_tax_amounts: [], automatic_tax: { enabled: true, status: "complete" }, created: 1700000000, due_date: null, subscription: null }), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/v1/tax/transactions/")) return new Response(JSON.stringify({ id: "tax_x", currency: "usd", customer: "cus_x", reference: "in_x", tax_date: 1700000000, type: "transaction", reversal: null, amount_total: 100 }), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/v1/customers/")) return new Response("Not Found", { status: 404 });
      return new Response(JSON.stringify({ data: [], has_more: false }), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    await expect(taxDisputeAuditHandler({ invoice_id: "in_x", tax_transaction_id: "tax_x" }, makeCtx())).rejects.toThrow();
  });

  it("kills conditional mutants: auto-tax disabled hint and no-VAT-ID hint", async () => {
    globalThis.fetch = mockMultiUrl({
      invoice: {
        id: "in_1TestDDD", status: "open", customer: "cus_TestDDD",
        amount_due: 50000, amount_paid: 0, total: 50000, tax: 5000,
        currency: "usd", total_tax_amounts: [],
        automatic_tax: { enabled: false, status: null },
        created: 1700000000, due_date: null, subscription: null,
      },
      taxTransaction: {
        id: "tax_TestDDD", currency: "usd", customer: "cus_TestDDD",
        reference: "in_1TestDDD", tax_date: 1700000000, type: "transaction",
        reversal: { original_transaction: "tax_orig_1" }, amount_total: 50000,
      },
      taxLineItems: { data: [], has_more: false },
      customer: {
        id: "cus_TestDDD", name: "Delta Inc", email: "billing@delta.com",
        tax_exempt: "none", currency: "usd", created: 1690000000,
      },
      taxIds: { data: [], has_more: false },
    });

    const result = await taxDisputeAuditHandler(
      { invoice_id: "in_1TestDDD", tax_transaction_id: "tax_TestDDD" },
      makeCtx(),
    );
    // Automatic tax disabled hint
    expect(result.hints.some((h: string) => h.includes("Automatic Stripe Tax was NOT enabled"))).toBe(true);
    // No VAT ID hint
    expect(result.hints.some((h: string) => h.includes("No VAT ID was registered for this customer"))).toBe(true);
    // Reversed hint
    expect(result.hints.some((h: string) => h.includes("already been reversed"))).toBe(true);
    // No line items hint
    expect(result.hints.some((h: string) => h.includes("Tax transaction line items could not be retrieved"))).toBe(true);
    // deriveTaxExemptLabel("none") => "Taxable"
    expect(result.content).toContain("Tax Status: Taxable");
    // Is Reversed: Yes
    expect(result.content).toContain("Is Reversed: Yes");
    // Reversal Of
    expect(result.content).toContain("Reversal Of: tax_orig_1");
    // No tax line items
    expect(result.content).toContain("No tax line items available.");
    // No VAT IDs
    expect(result.content).toContain("No VAT IDs registered at invoice time.");
    // Eligible: No
    expect(result.content).toContain("Eligible: No");
    // Due Date N/A and Subscription N/A
    expect(result.content).toContain("Subscription: N/A");
  });

});
