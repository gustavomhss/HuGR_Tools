import { describe, it, expect, vi, afterEach } from "vitest";
import { dailyRevenueReconciliationHandler } from "./handler.js";
import { StripeClient } from "../../adapter/client.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext {
  return { provider: new StripeClient({ apiToken: "sk_test_token_for_unit_tests_only_1234567890" }) };
}

function mockMultiResponse(responses: {
  charges: unknown;
  refunds: unknown;
  paymentRecords: unknown;
  chargesStatus?: number;
  refundsStatus?: number;
  paymentRecordsStatus?: number;
}) {
  return vi.fn(async (url: unknown) => {
    const u = String(url);
    if (u.includes("payment_attempt_records")) {
      return new Response(
        JSON.stringify(responses.paymentRecords),
        { status: responses.paymentRecordsStatus ?? 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (u.includes("/v1/refunds")) {
      return new Response(
        JSON.stringify(responses.refunds),
        { status: responses.refundsStatus ?? 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response(
      JSON.stringify(responses.charges),
      { status: responses.chargesStatus ?? 200, headers: { "Content-Type": "application/json" } },
    );
  });
}

// ─── Tests ───────────────────────────────────────────────────────

describe("dailyRevenueReconciliationHandler", () => {
  it("returns net revenue summary for a date with charges, refunds, and off-Stripe records", async () => {
    globalThis.fetch = mockMultiResponse({
      charges: {
        object: "list",
        has_more: false,
        data: [
          { id: "ch_001", amount: 10000, amount_captured: 10000, amount_refunded: 0, currency: "usd", status: "succeeded", customer: "cus_AAA", payment_intent: "pi_001", created: 1705276800, failure_code: null },
          { id: "ch_002", amount: 5000, amount_captured: 5000, amount_refunded: 5000, currency: "usd", status: "succeeded", customer: "cus_BBB", payment_intent: "pi_002", created: 1705280400, failure_code: null },
          { id: "ch_003", amount: 2000, amount_captured: 2000, amount_refunded: 0, currency: "eur", status: "succeeded", customer: "cus_CCC", payment_intent: "pi_003", created: 1705284000, failure_code: null },
        ],
      },
      refunds: {
        object: "list",
        has_more: false,
        data: [
          { id: "re_001", amount: 5000, currency: "usd", charge: "ch_002", payment_intent: "pi_002", status: "succeeded", reason: "requested_by_customer", created: 1705290000 },
        ],
      },
      paymentRecords: {
        object: "list",
        has_more: false,
        data: [
          { id: "par_001", amount_requested: 3000, currency: "usd", payment_record: null, outcome: { type: "authorized" }, created: 1705285000 },
        ],
      },
    });

    const result = await dailyRevenueReconciliationHandler({ date: "2024-01-15" }, makeCtx());
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Daily Revenue Summary");
    expect(result.content).toContain("Off-Stripe Payment Records");
    expect(result.content).toContain("USD");
    expect(result.content).toContain("EUR");
    expect(result.content).toContain("par_001");
    expect(result.content).toContain("150.00");
    expect(result.content).toContain("20.00");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.content).toContain("Currency");
    expect(result.content).toContain("Gross Charges");
    expect(result.content).toContain("Total Refunds");
    // CSV headers
    expect(result.content).toContain("Net Revenue");
    expect(result.content).toContain("Charge Count");
    expect(result.content).toContain("Refund Count");
    // Section headers
    expect(result.content).toContain("Daily Revenue Summary");
    expect(result.content).toContain("Off-Stripe Payment Records");
    // Context line
    expect(result.content).toContain("2024-01-15");
    // Off-Stripe record CSV headers
    expect(result.content).toContain("Record ID");
    expect(result.content).toContain("Outcome");
    expect(result.content).toContain("Created");
    // Context line
    expect(result.content).toContain("Reconciliation for 2024-01-15");
    expect(result.content).toContain("3 charges");
    expect(result.content).toContain("1 refunds");
    expect(result.content).toContain("1 off-Stripe records");
    expect(result.content).toContain("2 currencies");
    // Computed values
    expect(result.content).toContain("50.00");  // USD refund
    expect(result.content).toContain("100.00"); // net revenue USD
    // Multiple currencies hint
    expect(result.hints.some((h) => h.includes("2 currencies detected"))).toBe(true);
    expect(result.hints.some((h) => h.includes("FX rate conversion"))).toBe(true);
    // Static hints
    expect(result.hints.some((h) => h.includes("smallest currency unit"))).toBe(true);
    expect(result.hints.some((h) => h.includes("succeeded"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Off-Stripe payment records"))).toBe(true);
    expect(result.hints.some((h) => h.includes("has_more is true"))).toBe(true);
    // Gap hint
    expect(result.hints.some((h) => h.includes("off-Stripe payment attempt records found"))).toBe(true);
    // Conditional: has_more is false → no truncation hint
    expect(result.hints.some((h) => h.includes("API response was truncated"))).toBe(false);
    // Conditional: net revenue >= 0 → no negative hint
    expect(result.hints.some((h) => h.includes("negative"))).toBe(false);
  });

  it("gap records trigger gap hint", async () => {
    globalThis.fetch = mockMultiResponse({
      charges: {
        object: "list", has_more: false,
        data: [
          { id: "ch_001", amount: 10000, amount_captured: 10000, amount_refunded: 0, currency: "usd", status: "succeeded", customer: "cus_AAA", payment_intent: "pi_001", created: 1705276800, failure_code: null },
        ],
      },
      refunds: { object: "list", has_more: false, data: [] },
      paymentRecords: {
        object: "list", has_more: false,
        data: [
          { id: "par_gap1", amount_requested: 3000, currency: "usd", payment_record: null, outcome: { type: "authorized" }, created: 1705285000 },
        ],
      },
    });

    const result = await dailyRevenueReconciliationHandler({ date: "2024-01-15" }, makeCtx());
    expect(result.hints.some((h) => h.includes("off-Stripe payment attempt records found"))).toBe(true);
    expect(result.hints.some((h) => h.includes("tl_payment_record_inspector"))).toBe(true);
  });

  it("negative net revenue triggers hint", async () => {
    globalThis.fetch = mockMultiResponse({
      charges: {
        object: "list", has_more: false,
        data: [
          { id: "ch_small", amount: 1000, amount_captured: 1000, amount_refunded: 0, currency: "usd", status: "succeeded", customer: "cus_AAA", payment_intent: "pi_001", created: 1705276800, failure_code: null },
        ],
      },
      refunds: {
        object: "list", has_more: false,
        data: [
          { id: "re_big", amount: 5000, currency: "usd", charge: "ch_old", payment_intent: "pi_old", status: "succeeded", reason: "requested_by_customer", created: 1705290000 },
        ],
      },
      paymentRecords: { object: "list", has_more: false, data: [] },
    });

    const result = await dailyRevenueReconciliationHandler({ date: "2024-01-15" }, makeCtx());
    expect(result.hints.some((h) => h.includes("negative"))).toBe(true);
    expect(result.hints.some((h) => h.includes("refunds exceeded charges"))).toBe(true);
  });

  it("raises error when charges API returns HTTP 500", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response("Internal Server Error", { status: 500 });
    });
    await expect(
      dailyRevenueReconciliationHandler({ date: "2024-01-15" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("returns empty summary when no charges or refunds exist for the date", async () => {
    globalThis.fetch = mockMultiResponse({
      charges: { object: "list", has_more: false, data: [] },
      refunds: { object: "list", has_more: false, data: [] },
      paymentRecords: { object: "list", has_more: false, data: [] },
    });

    const result = await dailyRevenueReconciliationHandler({ date: "2024-01-15" }, makeCtx());
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("No Charge data for 2024-01-15");
    expect(result.content).toContain("0 charges, 0 refunds, 0 off-Stripe records across 0 currencies");
    expect(result.content).toContain("## Daily Revenue Summary");
    expect(result.content).toContain("## Off-Stripe Payment Records");
    expect(Array.isArray(result.hints)).toBe(true);
    // Conditional: no gap records → no gap hint
    expect(result.hints.some((h) => h.includes("off-Stripe payment attempt records found"))).toBe(false);
    // Conditional: single currency (or zero) → no multi-currency hint
    expect(result.hints.some((h) => h.includes("currencies detected"))).toBe(false);
  });

  it("degrades gracefully when PaymentRecord API returns HTTP 404", async () => {
    globalThis.fetch = mockMultiResponse({
      charges: {
        object: "list",
        has_more: false,
        data: [
          { id: "ch_001", amount: 10000, amount_captured: 10000, amount_refunded: 0, currency: "usd", status: "succeeded", customer: "cus_AAA", payment_intent: "pi_001", created: 1705276800, failure_code: null },
        ],
      },
      refunds: { object: "list", has_more: false, data: [] },
      paymentRecords: { error: { type: "invalid_request_error", message: "No such resource" } },
      paymentRecordsStatus: 404,
    });

    const result = await dailyRevenueReconciliationHandler(
      { date: "2024-01-15", include_payment_records: true },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("USD");
    expect(result.content).toContain("100.00");
    expect(result.content).toContain("## Daily Revenue Summary");
    expect(result.content).toContain("## Off-Stripe Payment Records");
    expect(result.hints.some(h => h.includes("Partial data"))).toBe(true);
    expect(result.hints.some(h => h.includes("PaymentRecord"))).toBe(true);
    expect(result.hints.some(h => h.includes("unavailable"))).toBe(true);
  });

  it("has_more on charges triggers truncation hint", async () => {
    globalThis.fetch = mockMultiResponse({
      charges: {
        object: "list", has_more: true,
        data: [
          { id: "ch_001", amount: 10000, amount_captured: 10000, amount_refunded: 0, currency: "usd", status: "succeeded", customer: "cus_AAA", payment_intent: "pi_001", created: 1705276800, failure_code: null },
        ],
      },
      refunds: { object: "list", has_more: false, data: [] },
      paymentRecords: { object: "list", has_more: false, data: [] },
    });

    const result = await dailyRevenueReconciliationHandler({ date: "2024-01-15" }, makeCtx());
    expect(result.hints.some((h) => h.includes("API response was truncated"))).toBe(true);
    expect(result.hints.some((h) => h.includes("starting_after"))).toBe(true);
  });
  it("validates date is required", async () => { await expect(dailyRevenueReconciliationHandler({}, makeCtx())).rejects.toThrow(); });
  it("context line exact format for non-empty data", async () => { globalThis.fetch = mockMultiResponse({ charges: { object: "list", has_more: false, data: [{ id: "ch_001", amount: 10000, amount_captured: 10000, amount_refunded: 0, currency: "usd", status: "succeeded", customer: "cus_AAA", payment_intent: "pi_001", created: 1705276800, failure_code: null }] }, refunds: { object: "list", has_more: false, data: [] }, paymentRecords: { object: "list", has_more: false, data: [] } }); const r = await dailyRevenueReconciliationHandler({ date: "2024-01-15" }, makeCtx()); expect(r.content).toContain("Reconciliation for 2024-01-15"); expect(r.content).toContain("1 charges"); expect(r.content).toContain("0 refunds"); expect(r.content).toContain("1 currencies"); });
  it("Amount column present in off-Stripe table", async () => { globalThis.fetch = mockMultiResponse({ charges: { object: "list", has_more: false, data: [{ id: "ch_001", amount: 10000, amount_captured: 10000, amount_refunded: 0, currency: "usd", status: "succeeded", customer: "cus_AAA", payment_intent: "pi_001", created: 1705276800, failure_code: null }] }, refunds: { object: "list", has_more: false, data: [] }, paymentRecords: { object: "list", has_more: false, data: [{ id: "par_001", amount_requested: 3000, currency: "usd", payment_record: null, outcome: { type: "authorized" }, created: 1705285000 }] } }); const r = await dailyRevenueReconciliationHandler({ date: "2024-01-15" }, makeCtx()); expect(r.content).toContain("Amount"); expect(r.content).toContain("Record ID"); expect(r.content).toContain("Outcome"); });

  it("kills all surviving mutants: string literals, conditionals, operators", async () => {
    globalThis.fetch = mockMultiResponse({
      charges: {
        object: "list", has_more: false,
        data: [
          { id: "ch_001", amount: 10000, amount_captured: 10000, amount_refunded: 0, currency: "usd", status: "succeeded", customer: "cus_AAA", payment_intent: "pi_001", created: 1705276800, failure_code: null },
          { id: "ch_002", amount: 5000, amount_captured: 5000, amount_refunded: 5000, currency: "usd", status: "succeeded", customer: "cus_BBB", payment_intent: "pi_002", created: 1705280400, failure_code: null },
          { id: "ch_003", amount: 2000, amount_captured: 2000, amount_refunded: 0, currency: "eur", status: "succeeded", customer: "cus_CCC", payment_intent: "pi_003", created: 1705284000, failure_code: null },
          { id: "ch_fail", amount: 999, amount_captured: 0, amount_refunded: 0, currency: "usd", status: "failed", customer: "cus_DDD", payment_intent: null, created: 1705288000, failure_code: "card_declined" },
        ],
      },
      refunds: {
        object: "list", has_more: false,
        data: [
          { id: "re_001", amount: 5000, currency: "usd", charge: "ch_002", payment_intent: "pi_002", status: "succeeded", reason: "requested_by_customer", created: 1705290000 },
          { id: "re_pending", amount: 1000, currency: "usd", charge: "ch_001", payment_intent: "pi_001", status: "pending", reason: "requested_by_customer", created: 1705291000 },
        ],
      },
      paymentRecords: {
        object: "list", has_more: false,
        data: [
          { id: "par_001", amount_requested: 3000, currency: "usd", payment_record: null, outcome: { type: "authorized" }, created: 1705285000 },
          { id: "par_002", amount_requested: 1500, currency: "usd", payment_record: "pi_001", outcome: { type: "authorized" }, created: 1705286000 },
        ],
      },
    });
    const r = await dailyRevenueReconciliationHandler({ date: "2024-01-15" }, makeCtx());
    // All string literal kills
    expect(r.content).not.toContain("Stryker was here");
    // Section headers
    expect(r.content).toContain("## Daily Revenue Summary");
    expect(r.content).toContain("## Off-Stripe Payment Records");
    // Revenue CSV headers
    expect(r.content).toContain("Currency");
    expect(r.content).toContain("Gross Charges");
    expect(r.content).toContain("Total Refunds");
    expect(r.content).toContain("Net Revenue");
    expect(r.content).toContain("Charge Count");
    expect(r.content).toContain("Refund Count");
    // Gap CSV headers
    expect(r.content).toContain("Record ID");
    expect(r.content).toContain("Amount");
    expect(r.content).toContain("Outcome");
    expect(r.content).toContain("Created");
    // Context line
    expect(r.content).toContain("Reconciliation for 2024-01-15");
    expect(r.content).toContain("3 charges"); // only succeeded charges counted
    expect(r.content).toContain("1 refunds"); // only succeeded refunds counted
    expect(r.content).toContain("1 off-Stripe records"); // par_001 has no matching pi
    expect(r.content).toContain("2 currencies");
    // Data values: USD gross = 150.00, refunded = 50.00, net = 100.00
    expect(r.content).toContain("150.00");
    expect(r.content).toContain("50.00");
    expect(r.content).toContain("100.00");
    // EUR gross = 20.00
    expect(r.content).toContain("EUR");
    expect(r.content).toContain("20.00");
    // Gap record par_001 shown (no matching charge)
    expect(r.content).toContain("par_001");
    // par_002 is NOT a gap (matches pi_001)
    expect(r.content).not.toContain("par_002");
    // Failed charge excluded from gross
    expect(r.content).not.toContain("ch_fail");
    // Pending refund excluded
    // Static hints full text
    expect(r.hints.some((h: string) => h.includes("Stripe amounts are in the smallest currency unit"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Only charges with status 'succeeded' are counted toward gross revenue"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Uncaptured, pending, and failed charges are excluded"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Only refunds with status 'succeeded' are deducted"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Pending refunds are excluded"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Off-Stripe payment records come from /v1/payment_attempt_records"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("third-party PSPs reported to Stripe"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("If has_more is true on any API response"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("implement pagination for complete daily coverage"))).toBe(true);
    // Gap hint fires
    expect(r.hints.some((h: string) => h.includes("off-Stripe payment attempt records found with no matching Stripe charge"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("tl_payment_record_inspector"))).toBe(true);
    // Multi-currency hint fires
    expect(r.hints.some((h: string) => h.includes("2 currencies detected"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("FX rate conversion"))).toBe(true);
    // No negative revenue → no negative hint
    expect(r.hints.some((h: string) => h.includes("negative"))).toBe(false);
    // No has_more → no truncation hint
    expect(r.hints.some((h: string) => h.includes("API response was truncated"))).toBe(false);
    // No payment degraded → no partial data hint
    expect(r.hints.some((h: string) => h.includes("Partial data"))).toBe(false);
    // formatCreated output format: "YYYY-MM-DD HH:MM:SS"
    expect(r.content).toMatch(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/);
    // formatAmount: output uses decimal
    expect(r.content).toContain("30.00"); // par_001 amount
    // Currency sort: alphabetical (EUR before USD)
    const eurIdx = r.content.indexOf("EUR");
    const usdIdx = r.content.indexOf("USD");
    expect(eurIdx).toBeLessThan(usdIdx);
  });

  it("include_payment_records=false skips payment records API", async () => {
    globalThis.fetch = mockMultiResponse({
      charges: { object: "list", has_more: false, data: [{ id: "ch_001", amount: 10000, amount_captured: 10000, amount_refunded: 0, currency: "usd", status: "succeeded", customer: "cus_AAA", payment_intent: "pi_001", created: 1705276800, failure_code: null }] },
      refunds: { object: "list", has_more: false, data: [] },
      paymentRecords: { object: "list", has_more: false, data: [] },
    });
    const r = await dailyRevenueReconciliationHandler({ date: "2024-01-15", include_payment_records: false }, makeCtx());
    expect(r.content).toContain("0 off-Stripe records");
  });

  it("currency filter forwarded to charges API", async () => {
    let capturedUrl = "";
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/v1/charges") && !capturedUrl) capturedUrl = u;
      return new Response(JSON.stringify({ object: "list", has_more: false, data: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    await dailyRevenueReconciliationHandler({ date: "2024-01-15", currency: "eur" }, makeCtx());
    expect(capturedUrl).toContain("currency=eur");
  });

  it("refunds has_more also triggers truncation hint", async () => {
    globalThis.fetch = mockMultiResponse({
      charges: { object: "list", has_more: false, data: [{ id: "ch_001", amount: 10000, amount_captured: 10000, amount_refunded: 0, currency: "usd", status: "succeeded", customer: "cus_AAA", payment_intent: "pi_001", created: 1705276800, failure_code: null }] },
      refunds: { object: "list", has_more: true, data: [] },
      paymentRecords: { object: "list", has_more: false, data: [] },
    });
    const r = await dailyRevenueReconciliationHandler({ date: "2024-01-15" }, makeCtx());
    expect(r.hints.some((h: string) => h.includes("API response was truncated"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("starting_after"))).toBe(true);
  });

  it("throws ToolExecutionError with no_data code when refundsResp.data is null", async () => {
    globalThis.fetch = mockMultiResponse({
      charges: { object: "list", has_more: false, data: [{ id: "ch_001", amount: 10000, amount_captured: 10000, amount_refunded: 0, currency: "usd", status: "succeeded", customer: "cus_AAA", payment_intent: "pi_001", created: 1705276800, failure_code: null }] },
      refunds: { object: "list", has_more: false, data: null },
      paymentRecords: { object: "list", has_more: false, data: [] },
    });
    await expect(
      dailyRevenueReconciliationHandler({ date: "2024-01-15" }, makeCtx()),
    ).rejects.toMatchObject({ code: "no_data", message: expect.stringContaining("refund data") });
  });
});
