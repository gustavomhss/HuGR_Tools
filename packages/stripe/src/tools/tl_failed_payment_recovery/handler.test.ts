import { describe, it, expect, vi, afterEach } from "vitest";
import { failedPaymentRecoveryHandler } from "./handler.js";
import { StripeClient } from "../../stripe/client.js";
import type { ToolContext } from "../../server.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext {
  return { stripe: new StripeClient({ apiToken: "sk_test_token_for_unit_tests_only_1234567890" }) };
}

type FetchInput = RequestInfo | URL;

function mockByUrl(responseMap: Record<string, unknown>, errorPatterns: string[] = []) {
  return vi.fn(async (url: FetchInput) => {
    const urlStr = String(url);
    if (errorPatterns.some((p) => urlStr.includes(p))) {
      return new Response("Internal Server Error", { status: 500 });
    }
    for (const [pattern, data] of Object.entries(responseMap)) {
      if (urlStr.includes(pattern)) {
        return new Response(JSON.stringify(data), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
    }
    return new Response(JSON.stringify({ error: { message: "Not found" } }), { status: 404 });
  });
}

// ─── Shared mock data ─────────────────────────────────────────────

const invoiceC1 = {
  id: "in_test_001",
  status: "open",
  amount_due: 9900,
  amount_remaining: 9900,
  currency: "usd",
  customer: "cus_test_001",
  subscription: "sub_test_001",
  due_date: 1740000000,
  last_payment_error: {
    code: "card_declined",
    message: "Your card was declined.",
    type: "card_error",
    decline_code: "insufficient_funds",
  },
  attempt_count: 2,
  next_payment_attempt: 1740086400,
  collection_method: "charge_automatically",
};

const subscriptionC2 = {
  id: "sub_test_001",
  status: "past_due",
  customer: "cus_test_001",
  default_payment_method: "pm_test_001",
  current_period_end: 1742678400,
  current_period_start: 1740000000,
  cancel_at_period_end: false,
  days_until_due: null,
  collection_method: "charge_automatically",
  items: {
    data: [
      {
        id: "si_test_001",
        price: {
          id: "price_test_001",
          unit_amount: 9900,
          currency: "usd",
          recurring: { interval: "month", interval_count: 1 },
        },
      },
    ],
  },
};

const paymentMethodC3 = {
  id: "pm_test_001",
  type: "card",
  customer: "cus_test_001",
  livemode: false,
  created: 1735000000,
  card: {
    brand: "visa",
    last4: "4242",
    exp_month: 12,
    exp_year: 2027,
    funding: "credit",
    checks: { cvc_check: "pass", address_line1_check: "pass", address_postal_code_check: "pass" },
  },
  billing_details: {
    name: "Test Customer",
    email: "test@example.com",
    address: { city: "New York", country: "US", postal_code: "10001" },
  },
};

const creditSummaryC4 = {
  object: "billing.credit_balance_summary",
  balances: [
    {
      available_balance: { monetary: { currency: "usd", value: 5000 } },
      ledger_balance: { monetary: { currency: "usd", value: 5000 } },
    },
  ],
  customer: "cus_test_001",
  livemode: false,
};

const creditTxC5 = {
  object: "list",
  data: [
    {
      id: "cbtxn_test_001",
      created: 1739500000,
      type: "credit_grant_created",
      amount: { monetary: { currency: "usd", value: 5000 } },
      credit_grant: "cg_test_001",
      ending_balance: { monetary: { currency: "usd", value: 5000 } },
    },
  ],
  has_more: false,
};

// ─── Tests ────────────────────────────────────────────────────────

describe("failedPaymentRecoveryHandler", () => {
  it("happy path: all entities return full data with partial credit cover", async () => {
    globalThis.fetch = mockByUrl({
      "/v1/invoices/": invoiceC1,
      "/v1/subscriptions/": subscriptionC2,
      "/v1/payment_methods/": paymentMethodC3,
      "credit_balance_transactions": creditTxC5,
      "credit_balance_summary": creditSummaryC4,
    });

    const result = await failedPaymentRecoveryHandler({ invoice_id: "in_test_001" }, makeCtx());
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Recovery Summary");
    expect(result.content).toContain("Failed Invoice");
    expect(result.content).toContain("in_test_001");
    expect(result.content).toContain("PARTIAL_CREDIT_COVER");
    expect(result.content).toContain("Payment Method on File");
    expect(result.content).toContain("4242");
    expect(result.content).toContain("credit_grant_created");
    expect(Array.isArray(result.hints)).toBe(true);
    // Section headers
    expect(result.content).toContain("## Recovery Summary");
    expect(result.content).toContain("## Failed Invoice");
    expect(result.content).toContain("## Linked Subscription");
    expect(result.content).toContain("## Payment Method on File");
    expect(result.content).toContain("## Credit Balance");
    expect(result.content).toContain("## Recent Credit Transactions");
    // Recovery Summary KV labels
    expect(result.content).toContain("Viability: PARTIAL_CREDIT_COVER");
    expect(result.content).toContain("Dunning Position: ADVANCED_DUNNING");
    expect(result.content).toContain("Credit Surplus:");
    expect(result.content).toContain("Next Retry:");
    // Invoice table fields
    expect(result.content).toContain("Amount Due");
    expect(result.content).toContain("Amount Remaining");
    expect(result.content).toContain("Attempt Count");
    expect(result.content).toContain("Next Payment Attempt");
    expect(result.content).toContain("Collection Method");
    expect(result.content).toContain("Last Error Code");
    expect(result.content).toContain("Last Error Decline");
    expect(result.content).toContain("card_declined");
    expect(result.content).toContain("insufficient_funds");
    // Subscription table fields
    expect(result.content).toContain("Period Start");
    expect(result.content).toContain("Period End");
    expect(result.content).toContain("Cancel At Period End");
    expect(result.content).toContain("Plan Price");
    // Payment Method fields
    expect(result.content).toContain("Card Brand");
    expect(result.content).toContain("Card Last 4");
    expect(result.content).toContain("Expiry");
    expect(result.content).toContain("Funding");
    expect(result.content).toContain("CVC Check");
    expect(result.content).toContain("Billing Name");
    expect(result.content).toContain("Billing Email");
    expect(result.content).toContain("visa");
    expect(result.content).toContain("Test Customer");
    // Credit Balance KV
    expect(result.content).toContain("Available: 50.00 USD");
    expect(result.content).toContain("Ledger: 50.00 USD");
    // Credit Transaction CSV headers
    expect(result.content).toContain("Date");
    expect(result.content).toContain("Type");
    expect(result.content).toContain("Amount");
    expect(result.content).toContain("Ending Balance");
    // Context line
    expect(result.content).toContain("Recovery context for in_test_001");
    expect(result.content).toContain("USD");
    expect(result.content).toContain("outstanding");
    expect(result.content).toContain("viability: PARTIAL_CREDIT_COVER");
    expect(result.content).toContain("attempt 2");
    // Static hints content
    expect(result.hints.some((h) => h.includes("Invoice statuses:"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Subscription statuses:"))).toBe(true);
    expect(result.hints.some((h) => h.includes("decimal currency units"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Smart Retries"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Credit balance is applied automatically"))).toBe(true);
    // Conditional: PARTIAL_CREDIT_COVER hint
    expect(result.hints.join(" ")).toContain("Partial credit available");
    expect(result.hints.join(" ")).toContain("shortfall");
    // Conditional: past_due subscription hint
    expect(result.hints.join(" ")).toContain("past_due");
    expect(result.hints.join(" ")).toContain("Successful payment recovery will restore");
    // Conditional: card_declined hint
    expect(result.hints.join(" ")).toContain("card_declined");
    expect(result.hints.join(" ")).toContain("insufficient_funds");
    // Conditional: not FINAL_ATTEMPT so no final attempt hint
    expect(result.hints.join(" ")).not.toContain("transition to 'unpaid'");
    // Conditional: card not expired so no expired card hint
    expect(result.hints.some((h) => h.includes("appears expired"))).toBe(false);
    // Conditional: cancel_at_period_end is false so no cancel hint
    expect(result.hints.some((h) => h.includes("scheduled to cancel"))).toBe(false);
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("error: invoice not found returns 404", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({ error: { type: "invalid_request_error", message: "No such invoice: 'in_nonexistent'" } }),
        { status: 404, headers: { "Content-Type": "application/json" } },
      );
    });

    await expect(
      failedPaymentRecoveryHandler({ invoice_id: "in_nonexistent" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("edge case: subscription has no default_payment_method set", async () => {
    const subNoPayment = {
      id: "sub_test_002",
      status: "past_due",
      customer: "cus_test_002",
      default_payment_method: null,
      current_period_end: 1742678400,
      current_period_start: 1740000000,
      cancel_at_period_end: false,
      days_until_due: null,
      collection_method: "charge_automatically",
      items: {
        data: [
          {
            id: "si_test_002",
            price: {
              id: "price_002",
              unit_amount: 4900,
              currency: "usd",
              recurring: { interval: "month", interval_count: 1 },
            },
          },
        ],
      },
    };
    const invoiceNoPayment = {
      id: "in_test_002",
      status: "open",
      amount_due: 4900,
      amount_remaining: 4900,
      currency: "usd",
      customer: "cus_test_002",
      subscription: "sub_test_002",
      due_date: 1740000000,
      last_payment_error: {
        code: "card_declined",
        message: "No such payment method.",
        type: "card_error",
        decline_code: "card_not_supported",
      },
      attempt_count: 1,
      next_payment_attempt: null,
      collection_method: "charge_automatically",
    };

    let paymentMethodCallCount = 0;
    globalThis.fetch = vi.fn(async (url: FetchInput) => {
      const urlStr = String(url);
      if (urlStr.includes("/v1/payment_methods/")) {
        paymentMethodCallCount++;
        return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (urlStr.includes("/v1/invoices/")) {
        return new Response(JSON.stringify(invoiceNoPayment), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (urlStr.includes("/v1/subscriptions/")) {
        return new Response(JSON.stringify(subNoPayment), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (urlStr.includes("/v1/billing/credit_balance_transactions")) {
        return new Response(
          JSON.stringify({ data: [], has_more: false }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({ object: "billing.credit_balance_summary", balances: [], customer: "cus_test_002", livemode: false }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const result = await failedPaymentRecoveryHandler({ invoice_id: "in_test_002" }, makeCtx());
    expect(paymentMethodCallCount).toBe(0);
    expect(result.content).toContain("NO_CREDIT");
    expect(result.content).toContain("EARLY_DUNNING");
    expect(result.content).toContain("No default payment method");
    expect(result.content).toContain("No credit transactions");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.join(" ")).toContain("No default payment method");

  });

  it("partial failure: billing credit calls return 500, core data still rendered", async () => {
    const invoicePartial = {
      id: "in_test_003",
      status: "open",
      amount_due: 19900,
      amount_remaining: 19900,
      currency: "usd",
      customer: "cus_test_003",
      subscription: "sub_test_003",
      due_date: 1740000000,
      last_payment_error: {
        code: "card_declined",
        message: "Your card has expired.",
        type: "card_error",
        decline_code: "expired_card",
      },
      attempt_count: 3,
      next_payment_attempt: 1740172800,
      collection_method: "charge_automatically",
    };
    const subPartial = {
      id: "sub_test_003",
      status: "past_due",
      customer: "cus_test_003",
      default_payment_method: "pm_test_003",
      current_period_end: 1742678400,
      current_period_start: 1740000000,
      cancel_at_period_end: false,
      days_until_due: null,
      collection_method: "charge_automatically",
      items: {
        data: [
          {
            id: "si_test_003",
            price: {
              id: "price_003",
              unit_amount: 19900,
              currency: "usd",
              recurring: { interval: "month", interval_count: 1 },
            },
          },
        ],
      },
    };
    const pmExpired = {
      id: "pm_test_003",
      type: "card",
      customer: "cus_test_003",
      livemode: false,
      created: 1730000000,
      card: {
        brand: "mastercard",
        last4: "5555",
        exp_month: 1,
        exp_year: 2024,
        funding: "credit",
        checks: { cvc_check: "pass", address_line1_check: null, address_postal_code_check: null },
      },
      billing_details: {
        name: "Enterprise Corp",
        email: "billing@corp.com",
        address: { city: "San Francisco", country: "US", postal_code: "94105" },
      },
    };

    globalThis.fetch = mockByUrl(
      {
        "/v1/invoices/": invoicePartial,
        "/v1/subscriptions/": subPartial,
        "/v1/payment_methods/": pmExpired,
      },
      ["credit_balance"],
    );

    const result = await failedPaymentRecoveryHandler({ invoice_id: "in_test_003" }, makeCtx());
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("in_test_003");
    expect(result.content).toContain("sub_test_003");
    expect(result.content).toContain("5555");
    expect(result.content).toContain("NO_CREDIT");
    expect(result.content).toContain("ADVANCED_DUNNING");
    expect(result.content).toContain("mastercard");
    expect(result.content).toContain("Enterprise Corp");
    expect(result.content).toContain("billing@corp.com");
    expect(result.content).toContain("No credit transactions");
    expect(result.content).toContain("Available: 0.00 USD");
    expect(Array.isArray(result.hints)).toBe(true);
    // Expired card hint
    expect(result.hints.some((h) => h.includes("appears expired"))).toBe(true);
    expect(result.hints.some((h) => h.includes("1/2024"))).toBe(true);
    // Degraded hint
    expect(result.hints.join(" ")).toContain("unavailable");
    expect(result.hints.join(" ")).toContain("CreditBalanceSummary");
    // Conditional: past_due hint
    expect(result.hints.join(" ")).toContain("past_due");
    // Conditional: card_declined with expired_card
    expect(result.hints.join(" ")).toContain("card_declined");
    expect(result.hints.join(" ")).toContain("expired_card");
  });

  it("FULL_CREDIT_COVER triggers full credit hint", async () => {
    const invoiceLow = {
      ...invoiceC1,
      id: "in_test_low",
      amount_due: 3000,
      amount_remaining: 3000,
    };
    const creditHigh = {
      object: "billing.credit_balance_summary",
      balances: [{
        available_balance: { monetary: { currency: "usd", value: 5000 } },
        ledger_balance: { monetary: { currency: "usd", value: 5000 } },
      }],
      customer: "cus_test_001",
      livemode: false,
    };
    globalThis.fetch = mockByUrl({
      "/v1/invoices/": invoiceLow,
      "/v1/subscriptions/": subscriptionC2,
      "/v1/payment_methods/": paymentMethodC3,
      "credit_balance_transactions": creditTxC5,
      "credit_balance_summary": creditHigh,
    });

    const result = await failedPaymentRecoveryHandler({ invoice_id: "in_test_low" }, makeCtx());
    expect(result.content).toContain("FULL_CREDIT_COVER");
    expect(result.hints.some((h) => h.includes("fully covers"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Apply credit"))).toBe(true);
  });

  it("FINAL_ATTEMPT dunning triggers escalation hint", async () => {
    const invoiceFinal = {
      ...invoiceC1,
      id: "in_test_final",
      attempt_count: 5,
    };
    globalThis.fetch = mockByUrl({
      "/v1/invoices/": invoiceFinal,
      "/v1/subscriptions/": subscriptionC2,
      "/v1/payment_methods/": paymentMethodC3,
      "credit_balance_transactions": creditTxC5,
      "credit_balance_summary": creditSummaryC4,
    });

    const result = await failedPaymentRecoveryHandler({ invoice_id: "in_test_final" }, makeCtx());
    expect(result.content).toContain("FINAL_ATTEMPT");
    expect(result.hints.some((h) => h.includes("5 payment attempts"))).toBe(true);
    expect(result.hints.some((h) => h.includes("escalate"))).toBe(true);
  });

  it("cancel_at_period_end triggers cancellation hint", async () => {
    const subCancel = { ...subscriptionC2, cancel_at_period_end: true };
    globalThis.fetch = mockByUrl({
      "/v1/invoices/": invoiceC1,
      "/v1/subscriptions/": subCancel,
      "/v1/payment_methods/": paymentMethodC3,
      "credit_balance_transactions": creditTxC5,
      "credit_balance_summary": creditSummaryC4,
    });

    const result = await failedPaymentRecoveryHandler({ invoice_id: "in_test_001" }, makeCtx());
    expect(result.content).toContain("Cancel At Period End");
    expect(result.content).toContain("true");
    expect(result.hints.some((h) => h.includes("scheduled to cancel at period end"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Confirm the customer"))).toBe(true);
  });

  it("kills string literal mutants: invoice detail KV labels and static hints", async () => {
    globalThis.fetch = mockByUrl({ "/v1/invoices/in_test_001": invoiceC1, "/v1/customers/": { id: "cus_test_001", email: "user@example.com", name: "Test User", currency: "usd", balance: 0, default_source: null, invoice_settings: { default_payment_method: "pm_card_visa" }, created: 1700000000, livemode: false, metadata: {} }, "/v1/payment_methods/": paymentMethodC3, "/v1/subscriptions/": subscriptionC2, "/v1/customers/cus_test_001/balance_transactions": { data: [], has_more: false } });
    const r = await failedPaymentRecoveryHandler({ invoice_id: "in_test_001" }, makeCtx());
    // Invoice summary KV labels
    expect(r.content).toContain("in_test_001");
    expect(r.content).toContain("USD");
    expect(r.content).toContain("Recovery Summary");
    // Static hints
    expect(r.hints.some((h: string) => h.includes("Invoice statuses: draft=not finalized"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Stripe Smart Retries automatically retries"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("All monetary amounts shown in decimal"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Credit balance is applied automatically"))).toBe(true);
  });

  it("kills arithmetic mutants: amounts divided by 100, timestamps multiplied by 1000", async () => {
    globalThis.fetch = mockByUrl({
      "/v1/invoices/": invoiceC1,
      "/v1/subscriptions/": subscriptionC2,
      "/v1/payment_methods/": paymentMethodC3,
      "credit_balance_transactions": creditTxC5,
      "credit_balance_summary": creditSummaryC4,
    });
    const r = await failedPaymentRecoveryHandler({ invoice_id: "in_test_001" }, makeCtx());
    // amount_due=9900 / 100 = 99.00
    expect(r.content).toContain("99.00");
    expect(r.content).not.toContain("990000");
    // unit_amount=9900 / 100 = 99.00 (subscription plan price)
    expect(r.content).toContain("99.00 USD/month");
    // credit balance value=5000 / 100 = 50.00
    expect(r.content).toContain("50.00");
    // credit tx amount=5000 / 100 = 50.00
    expect(r.content).toContain("50.00 USD");
    // due_date=1740000000 * 1000 -> ISO date
    const dueDate = new Date(1740000000 * 1000).toISOString();
    expect(r.content).toContain(dueDate);
  });

  it("kills sort mutant: credit transactions sorted DESC by created", async () => {
    const creditTxMultiple = {
      object: "list",
      data: [
        { id: "cbtxn_old_sort", created: 1739000000, type: "debit", amount: { monetary: { currency: "usd", value: 1000 } }, credit_grant: "cg_1", ending_balance: { monetary: { currency: "usd", value: 4000 } } },
        { id: "cbtxn_new_sort", created: 1739800000, type: "credit_grant_created", amount: { monetary: { currency: "usd", value: 5000 } }, credit_grant: "cg_2", ending_balance: { monetary: { currency: "usd", value: 5000 } } },
      ],
      has_more: false,
    };
    globalThis.fetch = mockByUrl({
      "/v1/invoices/": invoiceC1,
      "/v1/subscriptions/": subscriptionC2,
      "/v1/payment_methods/": paymentMethodC3,
      "credit_balance_transactions": creditTxMultiple,
      "credit_balance_summary": creditSummaryC4,
    });
    const r = await failedPaymentRecoveryHandler({ invoice_id: "in_test_001" }, makeCtx());
    // Verify both transactions appear and newer one comes first
    // The newer transaction (1739800000) should be sorted before older (1739000000) since sort is DESC
    const newDate = new Date(1739800000 * 1000).toISOString();
    const oldDate = new Date(1739000000 * 1000).toISOString();
    const newDateIdx = r.content.indexOf(newDate);
    const oldDateIdx = r.content.indexOf(oldDate);
    expect(newDateIdx).toBeGreaterThan(-1);
    expect(oldDateIdx).toBeGreaterThan(-1);
    expect(newDateIdx).toBeLessThan(oldDateIdx);
  });

  it("kills boundary mutants: attempt_count>=4 FINAL, >=2 ADVANCED, else EARLY", async () => {
    // attempt_count=4 should be FINAL_ATTEMPT
    const invoiceFour = { ...invoiceC1, attempt_count: 4 };
    globalThis.fetch = mockByUrl({
      "/v1/invoices/": invoiceFour,
      "/v1/subscriptions/": subscriptionC2,
      "/v1/payment_methods/": paymentMethodC3,
      "credit_balance_transactions": creditTxC5,
      "credit_balance_summary": creditSummaryC4,
    });
    const r = await failedPaymentRecoveryHandler({ invoice_id: "in_test_001" }, makeCtx());
    expect(r.content).toContain("FINAL_ATTEMPT");
  });

  it("kills credit surplus mutants: creditSurplus=credit-remaining correctly computed", async () => {
    // credit=50.00, remaining=99.00 => surplus=-49.00 => PARTIAL
    globalThis.fetch = mockByUrl({
      "/v1/invoices/": invoiceC1,
      "/v1/subscriptions/": subscriptionC2,
      "/v1/payment_methods/": paymentMethodC3,
      "credit_balance_transactions": creditTxC5,
      "credit_balance_summary": creditSummaryC4,
    });
    const r = await failedPaymentRecoveryHandler({ invoice_id: "in_test_001" }, makeCtx());
    expect(r.content).toContain("Credit Surplus: -49.00 USD");
  });

  it("kills card expiry boundary mutants: exact year+month boundary check", async () => {
    // Card expires this exact month — should NOT be expired
    const now = new Date();
    const pmCurrentMonth = {
      ...paymentMethodC3,
      card: { ...paymentMethodC3.card, exp_month: now.getMonth() + 1, exp_year: now.getFullYear() },
    };
    globalThis.fetch = mockByUrl({
      "/v1/invoices/": invoiceC1,
      "/v1/subscriptions/": subscriptionC2,
      "/v1/payment_methods/": pmCurrentMonth,
      "credit_balance_transactions": creditTxC5,
      "credit_balance_summary": creditSummaryC4,
    });
    const r = await failedPaymentRecoveryHandler({ invoice_id: "in_test_001" }, makeCtx());
    expect(r.hints.some((h) => h.includes("appears expired"))).toBe(false);
  });

  it("kills Stryker was here mutant across all string literals", async () => {
    globalThis.fetch = mockByUrl({
      "/v1/invoices/": invoiceC1,
      "/v1/subscriptions/": subscriptionC2,
      "/v1/payment_methods/": paymentMethodC3,
      "credit_balance_transactions": creditTxC5,
      "credit_balance_summary": creditSummaryC4,
    });
    const r = await failedPaymentRecoveryHandler({ invoice_id: "in_test_001" }, makeCtx());
    expect(r.content).not.toContain("Stryker was here");
    for (const h of r.hints) expect(h).not.toContain("Stryker was here");
  });

  it("kills ObjectLiteral mutant: invoice and subscription tables have all fields", async () => {
    globalThis.fetch = mockByUrl({
      "/v1/invoices/": invoiceC1,
      "/v1/subscriptions/": subscriptionC2,
      "/v1/payment_methods/": paymentMethodC3,
      "credit_balance_transactions": creditTxC5,
      "credit_balance_summary": creditSummaryC4,
    });
    const r = await failedPaymentRecoveryHandler({ invoice_id: "in_test_001" }, makeCtx());
    // ObjectLiteral mutant replaces rows with {} => no table content
    expect(r.content).toContain("Field");
    expect(r.content).toContain("Value");
    expect(r.content).toContain("ID");
    expect(r.content).toContain("in_test_001");
    expect(r.content).toContain("sub_test_001");
    expect(r.content).toContain("pm_test_001");
    // Subscription table fields (kills ObjectLiteral on sub rows)
    expect(r.content).toContain("Default Payment Method");
    // Credit sections rendered (kills section builders)
    expect(r.content).toContain("## Credit Balance");
    expect(r.content).toContain("## Recent Credit Transactions");
  });

  it("kills ArrowFunction mutant: subscription items mapped correctly", async () => {
    globalThis.fetch = mockByUrl({
      "/v1/invoices/": invoiceC1,
      "/v1/subscriptions/": subscriptionC2,
      "/v1/payment_methods/": paymentMethodC3,
      "credit_balance_transactions": creditTxC5,
      "credit_balance_summary": creditSummaryC4,
    });
    const r = await failedPaymentRecoveryHandler({ invoice_id: "in_test_001" }, makeCtx());
    // ArrowFunction on items.map would return undefined => no plan price
    expect(r.content).toContain("Plan Price");
    expect(r.content).toContain("99.00 USD/month");
  });

  it("kills ConditionalExpression mutant: type===card && raw.card check", async () => {
    // Payment method with type=card and card details present
    globalThis.fetch = mockByUrl({
      "/v1/invoices/": invoiceC1,
      "/v1/subscriptions/": subscriptionC2,
      "/v1/payment_methods/": paymentMethodC3,
      "credit_balance_transactions": creditTxC5,
      "credit_balance_summary": creditSummaryC4,
    });
    const r = await failedPaymentRecoveryHandler({ invoice_id: "in_test_001" }, makeCtx());
    // Card details should be present (kills ConditionalExpression on type===card)
    expect(r.content).toContain("Card Brand");
    expect(r.content).toContain("visa");
    expect(r.content).toContain("4242");
    expect(r.content).toContain("12/2027");
    expect(r.content).toContain("credit");
    expect(r.content).toContain("pass");
  });

  it("kills LogicalOperator mutant: ?? vs && for optional values", async () => {
    globalThis.fetch = mockByUrl({
      "/v1/invoices/": invoiceC1,
      "/v1/subscriptions/": subscriptionC2,
      "/v1/payment_methods/": paymentMethodC3,
      "credit_balance_transactions": creditTxC5,
      "credit_balance_summary": creditSummaryC4,
    });
    const r = await failedPaymentRecoveryHandler({ invoice_id: "in_test_001" }, makeCtx());
    // default_payment_method ?? "none" — should show pm_test_001 not "none"
    expect(r.content).toContain("pm_test_001");
    // CVC check ?? "n/a" — should show "pass" not "n/a"
    expect(r.content).toContain("pass");
  });

  it("kills EqualityOperator boundary: creditSurplus >= 0 vs > 0", async () => {
    // credit = exactly equal to remaining => FULL_CREDIT_COVER
    const invoiceExact = { ...invoiceC1, amount_due: 5000, amount_remaining: 5000 };
    globalThis.fetch = mockByUrl({
      "/v1/invoices/": invoiceExact,
      "/v1/subscriptions/": subscriptionC2,
      "/v1/payment_methods/": paymentMethodC3,
      "credit_balance_transactions": creditTxC5,
      "credit_balance_summary": creditSummaryC4,
    });
    const r = await failedPaymentRecoveryHandler({ invoice_id: "in_test_001" }, makeCtx());
    // credit=50.00, remaining=50.00, surplus=0 => FULL (>= 0)
    expect(r.content).toContain("FULL_CREDIT_COVER");
    expect(r.content).toContain("Credit Surplus: 0.00");
  });

  it("kills next_payment_attempt null ?? none mutant", async () => {
    const invoiceNoRetry = { ...invoiceC1, next_payment_attempt: null };
    globalThis.fetch = mockByUrl({
      "/v1/invoices/": invoiceNoRetry,
      "/v1/subscriptions/": subscriptionC2,
      "/v1/payment_methods/": paymentMethodC3,
      "credit_balance_transactions": creditTxC5,
      "credit_balance_summary": creditSummaryC4,
    });
    const r = await failedPaymentRecoveryHandler({ invoice_id: "in_test_001" }, makeCtx());
    expect(r.content).toContain("none scheduled");
    expect(r.content).toContain("Next Retry: none scheduled");
  });

});
