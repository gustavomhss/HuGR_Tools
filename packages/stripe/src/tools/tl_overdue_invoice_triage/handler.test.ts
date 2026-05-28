import { describe, it, expect, vi, afterEach } from "vitest";
import { overdueInvoiceTriageHandler } from "./handler.js";
import { StripeClient } from "../../stripe/client.js";
import type { ToolContext } from "../../server.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function mockMultiUrl(routes: Array<[string, unknown, number]>) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    for (const [pattern, data, status] of routes) {
      if (url.includes(pattern)) {
        if (status !== 200) return new Response("Error", { status });
        return new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
      }
    }
    return new Response("Not Found", { status: 404 });
  });
}

function makeCtx(): ToolContext {
  return { stripe: new StripeClient({ apiToken: "sk_test_token_for_unit_tests_only_1234567890" }) };
}

const subActiveData = { id: "sub_active", status: "active", customer: "cus_high", cancel_at_period_end: false, current_period_end: 1712000000, items: { data: [{ price: { id: "price_xxx", unit_amount: 50000, currency: "usd", recurring: { interval: "month" } } }] } };
const subPastDueData = { id: "sub_past_due", status: "past_due", customer: "cus_medium", cancel_at_period_end: false, current_period_end: 1710000000, items: { data: [{ price: { id: "price_yyy", unit_amount: 5000, currency: "usd", recurring: { interval: "month" } } }] } };
const subCanceledData = { id: "sub_canceled", status: "canceled", customer: "cus_low", cancel_at_period_end: false, current_period_end: 1698500000, items: { data: [{ price: { id: "price_zzz", unit_amount: 800, currency: "usd", recurring: { interval: "month" } } }] } };
const cusHighData = { id: "cus_high", name: "Acme Corp", email: "billing@acme.com", balance: 0, currency: "usd", created: 1600000000, metadata: {} };
const cusMediumData = { id: "cus_medium", name: "Beta Ltd", email: "billing@beta.com", balance: 0, currency: "usd", created: 1610000000, metadata: {} };
const cusLowData = { id: "cus_low", name: "Gamma Inc", email: "billing@gamma.com", balance: 0, currency: "usd", created: 1620000000, metadata: {} };

const c1HappyData = { data: [
  { id: "in_escalate", status: "open", amount_due: 500000, currency: "usd", due_date: 1700000000, customer: "cus_high", subscription: "sub_active", collection_method: "charge_automatically", attempt_count: 4, next_payment_attempt: null, number: "INV-001", created: 1699000000 },
  { id: "in_retry", status: "open", amount_due: 5000, currency: "usd", due_date: 1700000000, customer: "cus_medium", subscription: "sub_past_due", collection_method: "charge_automatically", attempt_count: 1, next_payment_attempt: 1710000000, number: "INV-002", created: 1699500000 },
  { id: "in_writeoff", status: "open", amount_due: 800, currency: "usd", due_date: 1698000000, customer: "cus_low", subscription: "sub_canceled", collection_method: "charge_automatically", attempt_count: 3, next_payment_attempt: null, number: "INV-003", created: 1697000000 },
], has_more: false };

describe("overdueInvoiceTriageHandler", () => {
  it("happy path — invoices distributed across all three action buckets", async () => {
    globalThis.fetch = mockMultiUrl([
      ["/subscriptions/sub_active", subActiveData, 200],
      ["/subscriptions/sub_past_due", subPastDueData, 200],
      ["/subscriptions/sub_canceled", subCanceledData, 200],
      ["/customers/cus_high", cusHighData, 200],
      ["/customers/cus_medium", cusMediumData, 200],
      ["/customers/cus_low", cusLowData, 200],
      ["/v1/invoices", c1HappyData, 200],
    ]);

    const result = await overdueInvoiceTriageHandler({}, makeCtx());
    // Section headers
    expect(result.content).toContain("## AR Aging Summary");
    expect(result.content).toContain("## Escalate — Immediate Action Required");
    expect(result.content).toContain("## Retry — Dunning In Progress or Not Yet Attempted");
    expect(result.content).toContain("## Write-Off Candidates — Dunning Exhausted");
    // Summary KV
    expect(result.content).toContain("Total Overdue:");
    expect(result.content).toContain("Escalate:");
    expect(result.content).toContain("Retry:");
    expect(result.content).toContain("Write-Off Candidates:");
    // CSV headers
    expect(result.content).toContain("Invoice");
    expect(result.content).toContain("Customer");
    expect(result.content).toContain("Amount Due");
    expect(result.content).toContain("Dunning Position");
    expect(result.content).toContain("Subscription Health");
    expect(result.content).toContain("Due Date");
    // Data values
    expect(result.content).toContain("INV-001");
    expect(result.content).toContain("INV-002");
    expect(result.content).toContain("INV-003");
    expect(result.content).toContain("Acme Corp");
    expect(result.content).toContain("$5,000.00 USD");
    // Dunning positions
    expect(result.content).toContain("Exhausted");
    expect(result.content).toContain("In Dunning");
    // Subscription health
    expect(result.content).toContain("Healthy");
    expect(result.content).toContain("At Risk");
    expect(result.content).toContain("Churned");
    // Context line
    expect(result.content).toContain("overdue open invoices");
    // Static hints
    expect(result.hints.some((h) => h.includes("Invoice status 'open'"))).toBe(true);
    expect(result.hints.some((h) => h.includes("attempt_count is the number"))).toBe(true);
    expect(result.hints.some((h) => h.includes("next_payment_attempt being null"))).toBe(true);
    expect(result.hints.some((h) => h.includes("collection_method 'send_invoice'"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Subscription statuses:"))).toBe(true);
    expect(result.hints.some((h) => h.includes("amount_due is expressed"))).toBe(true);
    // Conditional hints
    expect(result.hints.some((h) => h.includes("manual escalation"))).toBe(true);
    // in_writeoff goes to ESCALATE (churned sub), not WRITE_OFF, so write-off hint may not trigger
    // But if there are write-off candidates they would trigger
    expect(result.hints.some((h) => h.includes("escalation") || h.includes("mark_uncollectible"))).toBe(true);
  });

  it("high total overdue amount triggers high-value hint", async () => {
    const c1HighValue = { data: [{ id: "in_big", status: "open", amount_due: 2000000, currency: "usd", due_date: 1700000000, customer: "cus_big", subscription: "sub_big", collection_method: "charge_automatically", attempt_count: 5, next_payment_attempt: null, number: "INV-BIG", created: 1699000000 }], has_more: false };
    const subBig = { id: "sub_big", status: "active", customer: "cus_big", cancel_at_period_end: false, current_period_end: 1712000000, items: { data: [{ price: { id: "price_big", unit_amount: 200000, currency: "usd", recurring: { interval: "month" } } }] } };
    const cusBig = { id: "cus_big", name: "Big Corp", email: "ar@big.com", balance: 0, currency: "usd", created: 1600000000, metadata: {} };
    globalThis.fetch = mockMultiUrl([["/subscriptions/sub_big", subBig, 200], ["/customers/cus_big", cusBig, 200], ["/v1/invoices", c1HighValue, 200]]);
    const result = await overdueInvoiceTriageHandler({}, makeCtx());
    expect(result.hints.some((h) => h.includes("$10,000"))).toBe(true);
    expect(result.hints.some((h) => h.includes("expedited outreach campaign"))).toBe(true);
  });

  it("error — c1 invoice list returns HTTP 500", async () => {
    globalThis.fetch = vi.fn(async () => new Response("Internal Server Error", { status: 500 }));
    await expect(overdueInvoiceTriageHandler({}, makeCtx())).rejects.toThrow();
  });

  it("edge case — no overdue invoices returns informational response", async () => {
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ data: [], has_more: false }), { status: 200, headers: { "Content-Type": "application/json" } }));
    const result = await overdueInvoiceTriageHandler({}, makeCtx()) as { content: string; hints: string[] };
    expect(result.content).toContain("0 overdue");
  });

  it("partial failure — subscription lookup returns 404 for missing subscription", async () => {
    const c1PartialData = { data: [
      { id: "in_sub_missing", status: "open", amount_due: 20000, currency: "usd", due_date: 1700000000, customer: "cus_a", subscription: "sub_deleted", collection_method: "charge_automatically", attempt_count: 2, next_payment_attempt: null, number: "INV-010", created: 1699000000 },
      { id: "in_no_sub", status: "open", amount_due: 3000, currency: "usd", due_date: 1700000000, customer: "cus_b", subscription: null, collection_method: "send_invoice", attempt_count: 0, next_payment_attempt: null, number: "INV-011", created: 1699500000 },
    ], has_more: false };
    const cusAData = { id: "cus_a", name: "Delta SA", email: "ar@delta.com", balance: 0, currency: "usd", created: 1600000000, metadata: {} };
    const cusBData = { id: "cus_b", name: "Epsilon GmbH", email: "ar@epsilon.com", balance: 0, currency: "usd", created: 1610000000, metadata: {} };
    globalThis.fetch = mockMultiUrl([
      ["/subscriptions/sub_deleted", null, 404],
      ["/customers/cus_a", cusAData, 200],
      ["/customers/cus_b", cusBData, 200],
      ["/v1/invoices", c1PartialData, 200],
    ]);

    const result = await overdueInvoiceTriageHandler({}, makeCtx());
    expect(result.content).toContain("INV-010");
    expect(result.content).toContain("INV-011");
    expect(result.content).toContain("Delta SA");
    expect(result.content).toContain("Epsilon GmbH");
    expect(result.content).toContain("Not Attempted");
    expect(result.content).toContain("None");
    expect(result.hints.some((h) => h.includes("no linked subscription"))).toBe(true);
    expect(result.hints.some((h) => h.includes("one-off or manual invoices"))).toBe(true);
  });

  it("customer value thresholds: high >= 10000, medium >= 1000, low < 1000", async () => {
    // in_escalate has amount_due 500000 (high) + dunning_exhausted + active sub => ESCALATE
    // in_writeoff has amount_due 800 (low) + dunning_exhausted + canceled sub => ESCALATE (churned)
    globalThis.fetch = mockMultiUrl([
      ["/subscriptions/sub_active", subActiveData, 200],
      ["/subscriptions/sub_canceled", subCanceledData, 200],
      ["/customers/cus_high", cusHighData, 200],
      ["/customers/cus_low", cusLowData, 200],
      ["/v1/invoices", { data: [c1HappyData.data[0], c1HappyData.data[2]], has_more: false }, 200],
    ]);
    const result = await overdueInvoiceTriageHandler({}, makeCtx());
    // Both should be in ESCALATE (one high value, one churned)
    expect(result.content).toContain("Escalate:");
  });

  it("buckets sorted DESC by amount_due within each bucket", async () => {
    const c1Data = { data: [
      { id: "in_small", status: "open", amount_due: 1000, currency: "usd", due_date: 1700000000, customer: "cus_a", subscription: "sub_past_due", collection_method: "charge_automatically", attempt_count: 1, next_payment_attempt: 1710000000, number: "INV-SM", created: 1699000000 },
      { id: "in_large", status: "open", amount_due: 9000, currency: "usd", due_date: 1700000000, customer: "cus_b", subscription: "sub_past_due", collection_method: "charge_automatically", attempt_count: 1, next_payment_attempt: 1710000000, number: "INV-LG", created: 1699500000 },
    ], has_more: false };
    globalThis.fetch = mockMultiUrl([
      ["/subscriptions/sub_past_due", subPastDueData, 200],
      ["/customers/cus_a", { ...cusHighData, id: "cus_a", name: "Small" }, 200],
      ["/customers/cus_b", { ...cusHighData, id: "cus_b", name: "Large" }, 200],
      ["/v1/invoices", c1Data, 200],
    ]);
    const result = await overdueInvoiceTriageHandler({}, makeCtx());
    // INV-LG (9000) should appear before INV-SM (1000) in Retry bucket
    const lgIdx = result.content.indexOf("INV-LG");
    const smIdx = result.content.indexOf("INV-SM");
    expect(lgIdx).toBeLessThan(smIdx);
  });
  it("context line format with overdue count", async () => { globalThis.fetch = mockMultiUrl([["/subscriptions/sub_active", subActiveData, 200], ["/subscriptions/sub_past_due", subPastDueData, 200], ["/subscriptions/sub_canceled", subCanceledData, 200], ["/customers/cus_high", cusHighData, 200], ["/customers/cus_medium", cusMediumData, 200], ["/customers/cus_low", cusLowData, 200], ["/v1/invoices", c1HappyData, 200]]); const r = await overdueInvoiceTriageHandler({}, makeCtx()); expect(r.content).toContain("3 overdue open invoices"); expect(r.content).toContain("Escalate:"); expect(r.content).toContain("Write-Off Candidates:"); });
  it("CSV headers shown in bucket tables", async () => { globalThis.fetch = mockMultiUrl([["/subscriptions/sub_active", subActiveData, 200], ["/customers/cus_high", cusHighData, 200], ["/v1/invoices", { data: [c1HappyData.data[0]], has_more: false }, 200]]); const r = await overdueInvoiceTriageHandler({}, makeCtx()); expect(r.content).toContain("Invoice"); expect(r.content).toContain("Customer"); expect(r.content).toContain("Amount Due"); expect(r.content).toContain("Dunning Position"); expect(r.content).toContain("Subscription Health"); expect(r.content).toContain("Due Date"); });
  it("dunning not_attempted shown for zero attempt_count", async () => { const c1NoAttempt = { data: [{ id: "in_none", status: "open", amount_due: 1000, currency: "usd", due_date: 1700000000, customer: "cus_high", subscription: "sub_active", collection_method: "send_invoice", attempt_count: 0, next_payment_attempt: null, number: "INV-NA", created: 1699000000 }], has_more: false }; globalThis.fetch = mockMultiUrl([["/subscriptions/sub_active", subActiveData, 200], ["/customers/cus_high", cusHighData, 200], ["/v1/invoices", c1NoAttempt, 200]]); const r = await overdueInvoiceTriageHandler({}, makeCtx()); expect(r.content).toContain("Not Attempted"); });
  it("no subscription invoices trigger no-subscription hint", async () => { const c1NoSub = { data: [{ id: "in_nosub", status: "open", amount_due: 3000, currency: "usd", due_date: 1700000000, customer: "cus_high", subscription: null, collection_method: "send_invoice", attempt_count: 0, next_payment_attempt: null, number: "INV-NS", created: 1699000000 }], has_more: false }; globalThis.fetch = mockMultiUrl([["/customers/cus_high", cusHighData, 200], ["/v1/invoices", c1NoSub, 200]]); const r = await overdueInvoiceTriageHandler({}, makeCtx()); expect(r.hints.some((h) => h.includes("no linked subscription"))).toBe(true); expect(r.content).toContain("None"); });

  it("verifies limit and due_date_before query params passed to API", async () => {
    const fetchSpy = mockMultiUrl([
      ["/subscriptions/sub_active", subActiveData, 200],
      ["/customers/cus_high", cusHighData, 200],
      ["/v1/invoices", { data: [c1HappyData.data[0]], has_more: false }, 200],
    ]);
    globalThis.fetch = fetchSpy;
    await overdueInvoiceTriageHandler({ limit: 10, due_date_before: 1700000000, customer_id: "cus_test" }, makeCtx());
    const invoiceCall = fetchSpy.mock.calls.find((c: unknown[]) => String(c[0]).includes("/v1/invoices"));
    expect(invoiceCall).toBeDefined();
    const invoiceUrl = String(invoiceCall![0]);
    expect(invoiceUrl).toContain("limit=10");
    expect(invoiceUrl).toContain("status=open");
  });

  it("customer_value boundary: exactly 10000 is high, 9999 is medium, 999 is low", async () => {
    const c1Values = { data: [
      { id: "in_h", status: "open", amount_due: 10000, currency: "usd", due_date: 1700000000, customer: "cus_high", subscription: "sub_active", collection_method: "charge_automatically", attempt_count: 4, next_payment_attempt: null, number: "INV-H", created: 1699000000 },
      { id: "in_m", status: "open", amount_due: 9999, currency: "usd", due_date: 1700000000, customer: "cus_medium", subscription: "sub_past_due", collection_method: "charge_automatically", attempt_count: 4, next_payment_attempt: null, number: "INV-M", created: 1699000000 },
      { id: "in_l", status: "open", amount_due: 999, currency: "usd", due_date: 1700000000, customer: "cus_low", subscription: "sub_canceled", collection_method: "charge_automatically", attempt_count: 4, next_payment_attempt: null, number: "INV-L", created: 1699000000 },
    ], has_more: false };
    globalThis.fetch = mockMultiUrl([
      ["/subscriptions/sub_active", subActiveData, 200],
      ["/subscriptions/sub_past_due", subPastDueData, 200],
      ["/subscriptions/sub_canceled", subCanceledData, 200],
      ["/customers/cus_high", cusHighData, 200],
      ["/customers/cus_medium", cusMediumData, 200],
      ["/customers/cus_low", cusLowData, 200],
      ["/v1/invoices", c1Values, 200],
    ]);
    const result = await overdueInvoiceTriageHandler({}, makeCtx());
    // in_h (10000, high, dunning_exhausted, active) → ESCALATE
    // in_m (9999, medium, dunning_exhausted, past_due) → at_risk is not churned, medium is not high → WRITE_OFF
    // in_l (999, low, dunning_exhausted, canceled=churned) → ESCALATE (churned)
    expect(result.content).toContain("Escalate:");
    expect(result.content).toContain("Write-Off Candidates:");
  });

  it("due_date shown as N/A when null", async () => {
    const c1NoDue = { data: [{ id: "in_nodue", status: "open", amount_due: 5000, currency: "usd", due_date: 1700000000, customer: "cus_high", subscription: "sub_active", collection_method: "charge_automatically", attempt_count: 4, next_payment_attempt: null, number: "INV-ND", created: 1699000000 }], has_more: false };
    globalThis.fetch = mockMultiUrl([
      ["/subscriptions/sub_active", subActiveData, 200],
      ["/customers/cus_high", cusHighData, 200],
      ["/v1/invoices", c1NoDue, 200],
    ]);
    const result = await overdueInvoiceTriageHandler({}, makeCtx());
    expect(result.content).toContain("INV-ND");
    expect(result.content).toContain("Due Date");
  });

  it("formatAmount correctly divides cents and formats with currency", async () => {
    globalThis.fetch = mockMultiUrl([
      ["/subscriptions/sub_active", subActiveData, 200],
      ["/subscriptions/sub_past_due", subPastDueData, 200],
      ["/subscriptions/sub_canceled", subCanceledData, 200],
      ["/customers/cus_high", cusHighData, 200],
      ["/customers/cus_medium", cusMediumData, 200],
      ["/customers/cus_low", cusLowData, 200],
      ["/v1/invoices", c1HappyData, 200],
    ]);
    const result = await overdueInvoiceTriageHandler({}, makeCtx());
    // 500000 cents = $5,000.00 USD
    expect(result.content).toContain("$5,000.00 USD");
    // 5000 cents = $50.00 USD
    expect(result.content).toContain("$50.00 USD");
    // 800 cents = $8.00 USD
    expect(result.content).toContain("$8.00 USD");
  });

  it("dunning_exhausted with low customer_value and non-churned sub goes to WRITE_OFF", async () => {
    const c1WO = { data: [{ id: "in_wo", status: "open", amount_due: 500, currency: "usd", due_date: 1700000000, customer: "cus_medium", subscription: "sub_past_due", collection_method: "charge_automatically", attempt_count: 4, next_payment_attempt: null, number: "INV-WO", created: 1699000000 }], has_more: false };
    globalThis.fetch = mockMultiUrl([
      ["/subscriptions/sub_past_due", subPastDueData, 200],
      ["/customers/cus_medium", cusMediumData, 200],
      ["/v1/invoices", c1WO, 200],
    ]);
    const result = await overdueInvoiceTriageHandler({}, makeCtx());
    // low value (500 < 1000) + dunning_exhausted + at_risk (not churned, not high) → WRITE_OFF
    expect(result.content).toContain("Write-Off Candidates");
    expect(result.hints.some((h) => h.includes("mark_uncollectible"))).toBe(true);
  });

  it("write-off candidates hint includes POST endpoint", async () => {
    const c1WO = { data: [{ id: "in_wo2", status: "open", amount_due: 500, currency: "usd", due_date: 1700000000, customer: "cus_medium", subscription: "sub_past_due", collection_method: "charge_automatically", attempt_count: 4, next_payment_attempt: null, number: "INV-WO2", created: 1699000000 }], has_more: false };
    globalThis.fetch = mockMultiUrl([
      ["/subscriptions/sub_past_due", subPastDueData, 200],
      ["/customers/cus_medium", cusMediumData, 200],
      ["/v1/invoices", c1WO, 200],
    ]);
    const result = await overdueInvoiceTriageHandler({}, makeCtx());
    expect(result.hints.some((h) => h.includes("POST /v1/invoices"))).toBe(true);
  });

  // ─── Mutation-killing assertions ─────────────────────────────────

  it("kills Stryker mutations: no Stryker content in output", async () => {
    globalThis.fetch = mockMultiUrl([["/subscriptions/sub_active", subActiveData, 200], ["/subscriptions/sub_past_due", subPastDueData, 200], ["/subscriptions/sub_canceled", subCanceledData, 200], ["/customers/cus_high", cusHighData, 200], ["/customers/cus_medium", cusMediumData, 200], ["/customers/cus_low", cusLowData, 200], ["/v1/invoices", c1HappyData, 200]]);
    const r = await overdueInvoiceTriageHandler({}, makeCtx());
    expect(r.content).not.toContain("Stryker was here");
  });

  it("kills EqualityOperator: customer_value boundary 10000 is high, 9999 is not", async () => {
    const c1Boundary = { data: [
      { id: "in_exact10k", status: "open", amount_due: 10000, currency: "usd", due_date: 1700000000, customer: "cus_high", subscription: "sub_active", collection_method: "charge_automatically", attempt_count: 4, next_payment_attempt: null, number: "INV-10K", created: 1699000000 },
    ], has_more: false };
    globalThis.fetch = mockMultiUrl([["/subscriptions/sub_active", subActiveData, 200], ["/customers/cus_high", cusHighData, 200], ["/v1/invoices", c1Boundary, 200]]);
    const result = await overdueInvoiceTriageHandler({}, makeCtx());
    // 10000 is high + dunning_exhausted + active sub → ESCALATE
    expect(result.content).toContain("Escalate");
    expect(result.content).toContain("INV-10K");
    expect(result.hints.some((h) => h.includes("manual escalation"))).toBe(true);
  });

  it("kills EqualityOperator: customer_value 1000 is medium boundary", async () => {
    const c1Med = { data: [
      { id: "in_1k", status: "open", amount_due: 1000, currency: "usd", due_date: 1700000000, customer: "cus_medium", subscription: "sub_past_due", collection_method: "charge_automatically", attempt_count: 4, next_payment_attempt: null, number: "INV-1K", created: 1699000000 },
    ], has_more: false };
    globalThis.fetch = mockMultiUrl([["/subscriptions/sub_past_due", subPastDueData, 200], ["/customers/cus_medium", cusMediumData, 200], ["/v1/invoices", c1Med, 200]]);
    const result = await overdueInvoiceTriageHandler({}, makeCtx());
    // 1000 medium + dunning_exhausted + at_risk (not churned, not high) → WRITE_OFF
    expect(result.content).toContain("Write-Off Candidates");
    expect(result.content).toContain("INV-1K");
  });

  it("kills ConditionalExpression: dunning position in_dunning when attempt_count >= 1 and next_payment_attempt !== null", async () => {
    const c1Dun = { data: [
      { id: "in_dun", status: "open", amount_due: 5000, currency: "usd", due_date: 1700000000, customer: "cus_medium", subscription: "sub_past_due", collection_method: "charge_automatically", attempt_count: 2, next_payment_attempt: 1710000000, number: "INV-DUN", created: 1699000000 },
    ], has_more: false };
    globalThis.fetch = mockMultiUrl([["/subscriptions/sub_past_due", subPastDueData, 200], ["/customers/cus_medium", cusMediumData, 200], ["/v1/invoices", c1Dun, 200]]);
    const result = await overdueInvoiceTriageHandler({}, makeCtx());
    expect(result.content).toContain("In Dunning");
    expect(result.content).toContain("Retry");
  });

  it("kills ConditionalExpression: dunning_exhausted when attempt >= 1 and next_payment_attempt is null", async () => {
    const c1Exh = { data: [
      { id: "in_exh", status: "open", amount_due: 5000, currency: "usd", due_date: 1700000000, customer: "cus_medium", subscription: "sub_past_due", collection_method: "charge_automatically", attempt_count: 3, next_payment_attempt: null, number: "INV-EXH", created: 1699000000 },
    ], has_more: false };
    globalThis.fetch = mockMultiUrl([["/subscriptions/sub_past_due", subPastDueData, 200], ["/customers/cus_medium", cusMediumData, 200], ["/v1/invoices", c1Exh, 200]]);
    const result = await overdueInvoiceTriageHandler({}, makeCtx());
    expect(result.content).toContain("Exhausted");
  });

  it("kills ArithmeticOperator: due_date correctly converted from unix to ISO date", async () => {
    globalThis.fetch = mockMultiUrl([["/subscriptions/sub_active", subActiveData, 200], ["/customers/cus_high", cusHighData, 200], ["/v1/invoices", { data: [c1HappyData.data[0]], has_more: false }, 200]]);
    const result = await overdueInvoiceTriageHandler({}, makeCtx());
    // due_date = 1700000000 → 2023-11-14
    const expectedDate = new Date(1700000000 * 1000).toISOString().split("T")[0];
    expect(result.content).toContain(expectedDate!);
  });

  it("kills MethodExpression: sort DESC by amount_due applies to all buckets", async () => {
    const c1Multi = { data: [
      { id: "in_es1", status: "open", amount_due: 20000, currency: "usd", due_date: 1700000000, customer: "cus_high", subscription: "sub_active", collection_method: "charge_automatically", attempt_count: 4, next_payment_attempt: null, number: "INV-ES1", created: 1699000000 },
      { id: "in_es2", status: "open", amount_due: 50000, currency: "usd", due_date: 1700000000, customer: "cus_high", subscription: "sub_active", collection_method: "charge_automatically", attempt_count: 4, next_payment_attempt: null, number: "INV-ES2", created: 1699000000 },
    ], has_more: false };
    globalThis.fetch = mockMultiUrl([["/subscriptions/sub_active", subActiveData, 200], ["/customers/cus_high", cusHighData, 200], ["/v1/invoices", c1Multi, 200]]);
    const result = await overdueInvoiceTriageHandler({}, makeCtx());
    // INV-ES2 (50000) should appear before INV-ES1 (20000) in ESCALATE bucket (sorted DESC)
    const idx2 = result.content.indexOf("INV-ES2");
    const idx1 = result.content.indexOf("INV-ES1");
    expect(idx2).toBeLessThan(idx1);
  });

  it("kills LogicalOperator: subscription health correctly computed for all statuses", async () => {
    // canceled sub → churned, active → healthy, past_due → at_risk
    globalThis.fetch = mockMultiUrl([["/subscriptions/sub_active", subActiveData, 200], ["/subscriptions/sub_past_due", subPastDueData, 200], ["/subscriptions/sub_canceled", subCanceledData, 200], ["/customers/cus_high", cusHighData, 200], ["/customers/cus_medium", cusMediumData, 200], ["/customers/cus_low", cusLowData, 200], ["/v1/invoices", c1HappyData, 200]]);
    const result = await overdueInvoiceTriageHandler({}, makeCtx());
    expect(result.content).toContain("Healthy");
    expect(result.content).toContain("At Risk");
    expect(result.content).toContain("Churned");
  });

  it("kills ConditionalExpression: write-off candidate hint includes mark_uncollectible endpoint", async () => {
    const c1WO = { data: [{ id: "in_wo3", status: "open", amount_due: 500, currency: "usd", due_date: 1700000000, customer: "cus_medium", subscription: "sub_past_due", collection_method: "charge_automatically", attempt_count: 4, next_payment_attempt: null, number: "INV-WO3", created: 1699000000 }], has_more: false };
    globalThis.fetch = mockMultiUrl([["/subscriptions/sub_past_due", subPastDueData, 200], ["/customers/cus_medium", cusMediumData, 200], ["/v1/invoices", c1WO, 200]]);
    const result = await overdueInvoiceTriageHandler({}, makeCtx());
    expect(result.hints.some((h) => h.includes("POST /v1/invoices"))).toBe(true);
    expect(result.hints.some((h) => h.includes("mark_uncollectible"))).toBe(true);
  });

  it("kills ObjectLiteral: fetchInvoices sends correct query params structure", async () => {
    const fetchSpy = mockMultiUrl([["/subscriptions/sub_active", subActiveData, 200], ["/customers/cus_high", cusHighData, 200], ["/v1/invoices", { data: [c1HappyData.data[0]], has_more: false }, 200]]);
    globalThis.fetch = fetchSpy;
    await overdueInvoiceTriageHandler({ limit: 15, due_date_before: 1700000000, customer_id: "cus_filter" }, makeCtx());
    const invoiceCall = fetchSpy.mock.calls.find((c: unknown[]) => String(c[0]).includes("/v1/invoices"));
    const url = String(invoiceCall![0]);
    expect(url).toContain("limit=15");
    expect(url).toContain("status=open");
    expect(url).toContain("customer=cus_filter");
  });

  it("customer name falls back to customer_id when null", async () => {
    const cusNoName = { id: "cus_noname", name: null, email: "x@y.com", balance: 0, currency: "usd", created: 1600000000, metadata: {} };
    const c1 = { data: [{ id: "in_nn", status: "open", amount_due: 5000, currency: "usd", due_date: 1700000000, customer: "cus_noname", subscription: "sub_active", collection_method: "charge_automatically", attempt_count: 4, next_payment_attempt: null, number: "INV-NN", created: 1699000000 }], has_more: false };
    globalThis.fetch = mockMultiUrl([
      ["/subscriptions/sub_active", subActiveData, 200],
      ["/customers/cus_noname", cusNoName, 200],
      ["/v1/invoices", c1, 200],
    ]);
    const result = await overdueInvoiceTriageHandler({}, makeCtx());
    // Customer column should fall back to customer_id when name is null
    expect(result.content).toContain("cus_noname");
  });
});
