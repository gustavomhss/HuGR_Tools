import { describe, it, expect, vi, afterEach } from "vitest";
import { customerProfileVerifierHandler } from "./handler.js";
import { StripeClient } from "../../stripe/client.js";
import type { ToolContext } from "../../server.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function makeSequentialMock(responses: unknown[]) {
  let callIndex = 0;
  return vi.fn(async () => {
    const data = responses[callIndex++] ?? {};
    return new Response(JSON.stringify(data), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
}

function makeCtx(): ToolContext {
  return { stripe: new StripeClient({ apiToken: "sk_test_token_for_unit_tests_only_1234567890" }) };
}

const c1SingleMatch = {
  data: [
    {
      id: "cus_test001",
      email: "john.doe@example.com",
      name: "John Doe",
      phone: "+1-555-1234",
      description: "Enterprise customer",
      created: 1700000000,
      currency: "usd",
      balance: -500,
      address: {
        city: "San Francisco",
        country: "US",
        line1: "123 Main St",
        line2: null,
        postal_code: "94105",
        state: "CA",
      },
      shipping: {
        address: {
          city: "San Francisco",
          country: "US",
          line1: "123 Main St",
          line2: null,
          postal_code: "94105",
          state: "CA",
        },
        name: "John Doe",
        phone: "+1-555-1234",
      },
      default_source: null,
      tax_exempt: "none",
      delinquent: false,
      metadata: {},
    },
  ],
  has_more: false,
};

const c2SingleMatch = {
  id: "cus_test001",
  email: "john.doe@example.com",
  name: "John Doe",
  phone: "+1-555-1234",
  description: "Enterprise customer",
  created: 1700000000,
  currency: "usd",
  balance: -500,
  address: {
    city: "San Francisco",
    country: "US",
    line1: "123 Main St",
    line2: null,
    postal_code: "94105",
    state: "CA",
  },
  shipping: {
    address: {
      city: "San Francisco",
      country: "US",
      line1: "123 Main St",
      line2: null,
      postal_code: "94105",
      state: "CA",
    },
    name: "John Doe",
    phone: "+1-555-1234",
  },
  default_source: null,
  invoice_prefix: "JOHN",
  invoice_settings: {
    custom_fields: null,
    default_payment_method: "pm_test001",
    footer: null,
  },
  tax_exempt: "none",
  tax_ids: { data: [] },
  delinquent: false,
  livemode: false,
  metadata: {},
};

// ─── Tests ───────────────────────────────────────────────────────

describe("customerProfileVerifierHandler", () => {
  it("returns full profile for single customer match", async () => {
    globalThis.fetch = makeSequentialMock([c1SingleMatch, c2SingleMatch]);
    const result = await customerProfileVerifierHandler(
      { customer_email: "john.doe@example.com" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("cus_test001");
    expect(result.content).toContain("Customer Identity");
    expect(result.content).toContain("Billing Address");
    expect(result.content).toContain("San Francisco");
    expect(result.content).toContain("CA");
    expect(result.content).toContain("Shipping Address");
    expect(result.content).toContain("John Doe");
    expect(result.content).toContain("Account Settings");
    expect(result.content).toContain("Delinquent: No");
    expect(result.content).toContain("-5.00 USD");
    expect(result.content).toContain("2023-11-14");
    // Section headers
    expect(result.content).toContain("## Customer Identity");
    expect(result.content).toContain("## Billing Address");
    expect(result.content).toContain("## Shipping Address");
    expect(result.content).toContain("## Account Settings");
    expect(result.content).toContain("## Email Lookup Matches");
    // Identity KV labels
    expect(result.content).toContain("ID: cus_test001");
    expect(result.content).toContain("Email: john.doe@example.com");
    expect(result.content).toContain("Name: John Doe");
    expect(result.content).toContain("Phone: +1-555-1234");
    expect(result.content).toContain("Description: Enterprise customer");
    // Billing Address KV
    expect(result.content).toContain("Line1: 123 Main St");
    expect(result.content).toContain("City: San Francisco");
    expect(result.content).toContain("State: CA");
    expect(result.content).toContain("PostalCode: 94105");
    expect(result.content).toContain("Country: US");
    // Account Settings KV
    expect(result.content).toContain("TaxExempt: none");
    expect(result.content).toContain("Delinquent: No");
    expect(result.content).toContain("LiveMode: Test");
    expect(result.content).toContain("DefaultPaymentMethod: pm_test001");
    expect(result.content).toContain("InvoicePrefix: JOHN");
    // Balance
    expect(result.content).toContain("-5.00 USD");
    // Context line
    expect(result.content).toContain("Showing profile for customer cus_test001");
    expect(result.content).toContain("matched via email john.doe@example.com");
    // Email Lookup Matches CSV headers
    expect(result.content).toContain("ID");
    expect(result.content).toContain("Created");
    // Static hints
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("balance field"))).toBe(true);
    expect(result.hints.some((h) => h.includes("created field"))).toBe(true);
    expect(result.hints.some((h) => h.includes("tax_exempt"))).toBe(true);
    expect(result.hints.some((h) => h.includes("default_source"))).toBe(true);
    // Conditional: non-zero balance triggers balance hint
    expect(result.hints.some((h) => h.includes("non-zero credit balance"))).toBe(true);
    // Conditional: not delinquent so no delinquent hint
    expect(result.hints.some((h) => h.includes("marked as delinquent"))).toBe(false);
  });

  it("delinquent customer triggers delinquent hint", async () => {
    const c1Delinquent = {
      data: [{
        id: "cus_delinq",
        email: "late@example.com",
        name: "Late Payer",
        phone: null,
        description: null,
        created: 1700000000,
        currency: "usd",
        balance: 0,
        address: null,
        shipping: null,
        default_source: null,
        tax_exempt: "none",
        delinquent: true,
        metadata: {},
      }],
      has_more: false,
    };
    const c2Delinquent = {
      ...c1Delinquent.data[0],
      invoice_prefix: "LATE",
      invoice_settings: { custom_fields: null, default_payment_method: null, footer: null },
      tax_ids: { data: [] },
      livemode: false,
    };
    globalThis.fetch = makeSequentialMock([c1Delinquent, c2Delinquent]);
    const result = await customerProfileVerifierHandler(
      { customer_email: "late@example.com" },
      makeCtx(),
    );
    expect(result.content).toContain("Delinquent: Yes");
    expect(result.hints.some((h) => h.includes("delinquent"))).toBe(true);
  });

  it("raises noDataError when no customer matches email", async () => {
    globalThis.fetch = makeSequentialMock([{ data: [], has_more: false }]);
    await expect(
      customerProfileVerifierHandler(
        { customer_email: "nonexistent@example.com" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("handles multiple customers with same email address", async () => {
    const c1Multi = {
      data: [
        {
          id: "cus_test001",
          email: "shared@example.com",
          name: "Account A",
          phone: null,
          description: null,
          created: 1700000000,
          currency: "usd",
          balance: 0,
          address: null,
          shipping: null,
          default_source: null,
          tax_exempt: "none",
          delinquent: false,
          metadata: {},
        },
        {
          id: "cus_test002",
          email: "shared@example.com",
          name: "Account B",
          phone: null,
          description: null,
          created: 1710000000,
          currency: "eur",
          balance: 0,
          address: null,
          shipping: null,
          default_source: null,
          tax_exempt: "none",
          delinquent: false,
          metadata: {},
        },
      ],
      has_more: false,
    };
    const c2Multi = {
      id: "cus_test001",
      email: "shared@example.com",
      name: "Account A",
      phone: null,
      description: null,
      created: 1700000000,
      currency: "usd",
      balance: 0,
      address: null,
      shipping: null,
      default_source: null,
      invoice_prefix: "ACCA",
      invoice_settings: { custom_fields: null, default_payment_method: null, footer: null },
      tax_exempt: "none",
      tax_ids: { data: [] },
      delinquent: false,
      livemode: false,
      metadata: {},
    };
    globalThis.fetch = makeSequentialMock([c1Multi, c2Multi]);
    const result = await customerProfileVerifierHandler(
      { customer_email: "shared@example.com" },
      makeCtx(),
    );
    expect(result.content).toContain("cus_test001");
    expect(result.content).toContain("cus_test002");
    expect(result.content).toContain("Email Lookup Matches");
    expect(result.hints.some((h) => h.includes("2 customers share this email"))).toBe(true);

  });

  it("handles null address and shipping fields with em-dash placeholders", async () => {
    const c1Null = {
      data: [
        {
          id: "cus_test003",
          email: "minimal@example.com",
          name: null,
          phone: null,
          description: null,
          created: 1700000000,
          currency: "usd",
          balance: 0,
          address: null,
          shipping: null,
          default_source: null,
          tax_exempt: "none",
          delinquent: false,
          metadata: {},
        },
      ],
      has_more: false,
    };
    const c2Null = {
      id: "cus_test003",
      email: "minimal@example.com",
      name: null,
      phone: null,
      description: null,
      created: 1700000000,
      currency: "usd",
      balance: 0,
      address: null,
      shipping: null,
      default_source: null,
      invoice_prefix: null,
      invoice_settings: { custom_fields: null, default_payment_method: null, footer: null },
      tax_exempt: "none",
      tax_ids: { data: [] },
      delinquent: false,
      livemode: false,
      metadata: {},
    };
    globalThis.fetch = makeSequentialMock([c1Null, c2Null]);
    const result = await customerProfileVerifierHandler(
      { customer_email: "minimal@example.com" },
      makeCtx(),
    );
    expect(result.content).toContain("Line1: —");
    expect(result.content).toContain("City: —");
    expect(result.content).toContain("Country: —");
    expect(result.content).toContain("Name: —");
    expect(result.content).toContain("Phone: —");
    expect(Array.isArray(result.hints)).toBe(true);

  });

  it("kills string literal mutants: static hint full text and KV labels", async () => {
    globalThis.fetch = makeSequentialMock([c1SingleMatch, c2SingleMatch]);
    const r = await customerProfileVerifierHandler({ customer_email: "john.doe@example.com" }, makeCtx());
    expect(r.content).toContain("Line2:");
    expect(r.content).toContain("Currency: usd");
    expect(r.content).toContain("DefaultSource:");
    expect(r.hints.some((h: string) => h.includes("balance field is in the smallest currency unit"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("created field is a Unix timestamp in seconds since epoch"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("tax_exempt valid values: none | exempt | reverse"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("default_source references a legacy source or card object ID"))).toBe(true);
  });

  it("kills all surviving mutants: string literals, conditionals, operators", async () => {
    globalThis.fetch = makeSequentialMock([c1SingleMatch, c2SingleMatch]);
    const r = await customerProfileVerifierHandler({ customer_email: "john.doe@example.com" }, makeCtx());
    // All string literal kills
    expect(r.content).not.toContain("Stryker was here");
    // Section headers
    expect(r.content).toContain("## Customer Identity");
    expect(r.content).toContain("## Billing Address");
    expect(r.content).toContain("## Shipping Address");
    expect(r.content).toContain("## Account Settings");
    expect(r.content).toContain("## Email Lookup Matches");
    // Identity KV
    expect(r.content).toContain("ID:");
    expect(r.content).toContain("Email:");
    expect(r.content).toContain("Name:");
    expect(r.content).toContain("Phone:");
    expect(r.content).toContain("Description:");
    expect(r.content).toContain("Created:");
    // Billing KV
    expect(r.content).toContain("Line1:");
    expect(r.content).toContain("Line2:");
    expect(r.content).toContain("City:");
    expect(r.content).toContain("State:");
    expect(r.content).toContain("PostalCode:");
    expect(r.content).toContain("Country:");
    // Account Settings KV
    expect(r.content).toContain("Currency:");
    expect(r.content).toContain("Balance:");
    expect(r.content).toContain("DefaultSource:");
    expect(r.content).toContain("DefaultPaymentMethod:");
    expect(r.content).toContain("TaxExempt:");
    expect(r.content).toContain("Delinquent:");
    expect(r.content).toContain("LiveMode:");
    expect(r.content).toContain("InvoicePrefix:");
    // Data values
    expect(r.content).toContain("cus_test001");
    expect(r.content).toContain("john.doe@example.com");
    expect(r.content).toContain("John Doe");
    expect(r.content).toContain("+1-555-1234");
    expect(r.content).toContain("Enterprise customer");
    expect(r.content).toContain("123 Main St");
    expect(r.content).toContain("San Francisco");
    expect(r.content).toContain("CA");
    expect(r.content).toContain("94105");
    expect(r.content).toContain("US");
    expect(r.content).toContain("pm_test001");
    expect(r.content).toContain("JOHN");
    expect(r.content).toContain("Test");
    expect(r.content).toContain("-5.00 USD");
    expect(r.content).toContain("Delinquent: No");
    expect(r.content).toContain("LiveMode: Test");
    expect(r.content).toContain("TaxExempt: none");
    // Context line
    expect(r.content).toContain("Showing profile for customer cus_test001");
    expect(r.content).toContain("matched via email john.doe@example.com");
    // Static hints full text
    expect(r.hints.some((h: string) => h.includes("balance field is in the smallest currency unit (e.g., cents for USD); divide by 100"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("created field is a Unix timestamp in seconds since epoch"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("tax_exempt valid values: none | exempt | reverse"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("default_source references a legacy source or card object ID"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("invoice_settings.default_payment_method is the preferred modern"))).toBe(true);
    // Conditional: non-zero balance hint
    expect(r.hints.some((h: string) => h.includes("non-zero credit balance"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("correction handoff context"))).toBe(true);
    // Conditional: not delinquent → no delinquent hint
    expect(r.hints.some((h: string) => h.includes("marked as delinquent"))).toBe(false);
    // Conditional: single match → no multi-match hint
    expect(r.hints.some((h: string) => h.includes("share this email address"))).toBe(false);
  });

  it("direct customer_id lookup skips list API", async () => {
    globalThis.fetch = makeSequentialMock([c2SingleMatch]);
    const r = await customerProfileVerifierHandler({ customer_email: "john.doe@example.com", customer_id: "cus_test001" }, makeCtx());
    expect(r.content).toContain("cus_test001");
    expect(r.content).toContain("## Customer Identity");
    // No Email Lookup Matches section since we skipped list
    expect(r.content).not.toContain("## Email Lookup Matches");
  });

  it("case-insensitive email matching", async () => {
    const c1 = {
      data: [{
        id: "cus_upper",
        email: "JOHN.DOE@EXAMPLE.COM",
        name: "John Doe",
        phone: null,
        description: null,
        created: 1700000000,
        currency: "usd",
        balance: 0,
        address: null,
        shipping: null,
        default_source: null,
        tax_exempt: "none",
        delinquent: false,
        metadata: {},
      }],
      has_more: false,
    };
    const c2 = { ...c1.data[0], invoice_prefix: null, invoice_settings: { custom_fields: null, default_payment_method: null, footer: null }, tax_ids: { data: [] }, livemode: false };
    globalThis.fetch = makeSequentialMock([c1, c2]);
    const r = await customerProfileVerifierHandler({ customer_email: "john.doe@example.com" }, makeCtx());
    expect(r.content).toContain("cus_upper");
  });

});
