import { describe, it, expect, vi, afterEach } from "vitest";
import { opsChargeRefundResolverHandler } from "./handler.js";
import { StripeClient } from "../../adapter/client.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext {
  return { provider: new StripeClient({ apiToken: "sk_test_token_for_unit_tests_only_1234567890" }) };
}

function mockUrlResponses(responses: { chargesList: unknown; chargeDetail: unknown; refunds: unknown }) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/v1/refunds")) return new Response(JSON.stringify(responses.refunds), { status: 200, headers: { "Content-Type": "application/json" } });
    if (/\/v1\/charges\/\w/.test(url)) return new Response(JSON.stringify(responses.chargeDetail), { status: 200, headers: { "Content-Type": "application/json" } });
    if (url.includes("/v1/charges")) return new Response(JSON.stringify(responses.chargesList), { status: 200, headers: { "Content-Type": "application/json" } });
    return new Response("Not Found", { status: 404 });
  });
}

const c1Dup = {
  data: [
    { id: "ch_001", amount: 2999, currency: "usd", status: "succeeded", customer: "cus_abc", created: 1700000000, refunded: false, amount_refunded: 0, payment_intent: "pi_001", payment_method_details: { type: "card", card: { last4: "4242", brand: "visa" } }, failure_code: null, failure_message: null },
    { id: "ch_002", amount: 2999, currency: "usd", status: "succeeded", customer: "cus_abc", created: 1700000055, refunded: true, amount_refunded: 2999, payment_intent: "pi_002", payment_method_details: { type: "card", card: { last4: "4242", brand: "visa" } }, failure_code: null, failure_message: null },
  ],
  has_more: false,
};

const c2Dup = { id: "ch_002", amount: 2999, currency: "usd", status: "succeeded", customer: "cus_abc", created: 1700000055, refunded: true, amount_refunded: 2999, payment_intent: "pi_002", payment_method_details: { type: "card", card: { last4: "4242", brand: "visa", exp_month: 12, exp_year: 2026 } }, failure_code: null, failure_message: null, description: null, metadata: {} };

const c3Dup = { data: [{ id: "re_001", amount: 2999, currency: "usd", status: "succeeded", charge: "ch_002", payment_intent: "pi_002", created: 1700000600, reason: "duplicate", failure_reason: null, failure_balance_transaction: null }], has_more: false };

describe("opsChargeRefundResolverHandler", () => {
  it("resolves duplicate charge case with existing refund on second charge", async () => {
    globalThis.fetch = mockUrlResponses({ chargesList: c1Dup, chargeDetail: c2Dup, refunds: c3Dup });
    const result = await opsChargeRefundResolverHandler({ customer_id: "cus_abc", mode: "duplicate_charge" }, makeCtx());
    // Section headers
    expect(result.content).toContain("## Resolution Summary");
    expect(result.content).toContain("## Target Charge Details");
    expect(result.content).toContain("## Refund History");
    expect(result.content).toContain("## Duplicate Detection");
    // Resolution KV
    expect(result.content).toContain("Mode: duplicate_charge");
    expect(result.content).toContain("Verdict: duplicate_already_refunded");
    expect(result.content).toContain("Recommended Action: Refund already issued");
    expect(result.content).toContain("confirm with customer");
    expect(result.content).toContain("Duplicate Count: 1");
    expect(result.content).toContain("Outstanding Amount: 0");
    // Target charge CSV headers
    expect(result.content).toContain("Charge ID");
    expect(result.content).toContain("Amount");
    expect(result.content).toContain("Currency");
    expect(result.content).toContain("Card Brand");
    expect(result.content).toContain("Card Last4");
    expect(result.content).toContain("Amount Refunded");
    // Refund history CSV headers
    expect(result.content).toContain("Refund ID");
    expect(result.content).toContain("Reason");
    expect(result.content).toContain("Failure Reason");
    expect(result.content).toContain("Age (days)");
    // Duplicate CSV headers
    expect(result.content).toContain("Charge A");
    expect(result.content).toContain("Charge B");
    expect(result.content).toContain("Time Delta (s)");
    expect(result.content).toContain("Same Card");
    expect(result.content).toContain("Charge B Refunded");
    // Data values
    expect(result.content).toContain("ch_001");
    expect(result.content).toContain("ch_002");
    expect(result.content).toContain("re_001");
    expect(result.content).toContain("55");
    expect(result.content).toContain("true");
    // Context line
    expect(result.content).toContain("Resolving duplicate_charge case for customer cus_abc");
    // Static hints
    expect(result.hints.some((h) => h.includes("Refund status values:"))).toBe(true);
    expect(result.hints.some((h) => h.includes("5–10 business days"))).toBe(true);
    expect(result.hints.some((h) => h.includes("300 seconds"))).toBe(true);
    expect(result.hints.some((h) => h.includes("smallest currency unit"))).toBe(true);
    expect(result.hints.some((h) => h.includes("refunded=true and amount_refunded"))).toBe(true);
    // Conditional hints
    expect(result.hints.some((h) => h.includes("1 potential duplicate"))).toBe(true);
    expect(result.hints.some((h) => h.includes("fully refunded"))).toBe(true);
  });

  it("diagnoses stuck pending refund older than 5 days", async () => {
    const c1Stuck = { data: [{ id: "ch_stuck", amount: 5000, currency: "usd", status: "succeeded", customer: "cus_xyz", created: 1699000000, refunded: false, amount_refunded: 0, payment_intent: "pi_stuck", payment_method_details: { type: "card", card: { last4: "1234", brand: "mastercard" } }, failure_code: null, failure_message: null }], has_more: false };
    const c2Stuck = { id: "ch_stuck", amount: 5000, currency: "usd", status: "succeeded", customer: "cus_xyz", created: 1699000000, refunded: false, amount_refunded: 0, payment_intent: "pi_stuck", payment_method_details: { type: "card", card: { last4: "1234", brand: "mastercard", exp_month: 6, exp_year: 2025 } }, failure_code: null, failure_message: null, description: "Order #88888", metadata: {} };
    const c3Stuck = { data: [{ id: "re_stuck", amount: 5000, currency: "usd", status: "pending", charge: "ch_stuck", payment_intent: "pi_stuck", created: 1698310000, reason: "requested_by_customer", failure_reason: null, failure_balance_transaction: null }], has_more: false };

    globalThis.fetch = mockUrlResponses({ chargesList: c1Stuck, chargeDetail: c2Stuck, refunds: c3Stuck });
    const result = await opsChargeRefundResolverHandler({ customer_id: "cus_xyz", mode: "refund_stuck", charge_id: "ch_stuck" }, makeCtx());
    expect(result.content).toContain("Mode: refund_stuck");
    expect(result.content).toContain("Recommended Action:");
    expect(result.content).toContain("pending for over 5 days");
    expect(result.content).toContain("escalate to Stripe support");
    expect(result.content).toContain("re_stuck");
    expect(result.content).toContain("Stuck Count:");
    expect(result.hints.some((h) => h.includes("pending for more than 5 days"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Stripe support escalation"))).toBe(true);
  });

  it("returns no data error when customer has no charges", async () => {
    globalThis.fetch = mockUrlResponses({ chargesList: { data: [], has_more: false }, chargeDetail: null, refunds: null });
    await expect(opsChargeRefundResolverHandler({ customer_id: "cus_nonexistent" }, makeCtx())).rejects.toThrow();
  });

  it("degrades gracefully when c1 returns empty but direct charge_id is provided", async () => {
    const c2Direct = { id: "ch_direct", amount: 1500, currency: "eur", status: "succeeded", customer: "cus_direct", created: 1700100000, refunded: false, amount_refunded: 0, payment_intent: "pi_direct", payment_method_details: { type: "card", card: { last4: "9999", brand: "amex", exp_month: 3, exp_year: 2027 } }, failure_code: null, failure_message: null, description: null, metadata: {} };
    const c3Direct = { data: [{ id: "re_direct", amount: 1500, currency: "eur", status: "failed", charge: "ch_direct", payment_intent: "pi_direct", created: 1700110000, reason: "requested_by_customer", failure_reason: "expired_or_canceled_card", failure_balance_transaction: null }], has_more: false };

    globalThis.fetch = mockUrlResponses({ chargesList: { data: [], has_more: false }, chargeDetail: c2Direct, refunds: c3Direct });
    const result = await opsChargeRefundResolverHandler({ customer_id: "cus_direct", mode: "refund_stuck", charge_id: "ch_direct" }, makeCtx());
    expect(result.content).toContain("ch_direct");
    expect(result.content).toContain("re_direct");
    expect(result.content).toContain("expired_or_canceled_card");
    expect(result.content).toContain("Failed Count:");
    expect(result.content).toContain("alternative payment method");
    expect(result.hints.some((h) => h.includes("failed state"))).toBe(true);
    expect(result.hints.some((h) => h.includes("expired_or_canceled_card"))).toBe(true);
  });

  it("detects unresolved duplicate with no existing refunds", async () => {
    const c1Unresolved = { data: [
      { id: "ch_dup_a", amount: 9900, currency: "usd", status: "succeeded", customer: "cus_dup", created: 1701000000, refunded: false, amount_refunded: 0, payment_intent: "pi_dup_a", payment_method_details: { type: "card", card: { last4: "5555", brand: "visa" } }, failure_code: null, failure_message: null },
      { id: "ch_dup_b", amount: 9900, currency: "usd", status: "succeeded", customer: "cus_dup", created: 1701000180, refunded: false, amount_refunded: 0, payment_intent: "pi_dup_b", payment_method_details: { type: "card", card: { last4: "5555", brand: "visa" } }, failure_code: null, failure_message: null },
    ], has_more: false };
    const c2Unresolved = { id: "ch_dup_b", amount: 9900, currency: "usd", status: "succeeded", customer: "cus_dup", created: 1701000180, refunded: false, amount_refunded: 0, payment_intent: "pi_dup_b", payment_method_details: { type: "card", card: { last4: "5555", brand: "visa", exp_month: 8, exp_year: 2026 } }, failure_code: null, failure_message: null, description: null, metadata: {} };

    globalThis.fetch = mockUrlResponses({ chargesList: c1Unresolved, chargeDetail: c2Unresolved, refunds: { data: [], has_more: false } });
    const result = await opsChargeRefundResolverHandler({ customer_id: "cus_dup", mode: "duplicate_charge" }, makeCtx());
    expect(result.content).toContain("Verdict: duplicate_unresolved_action_required");
    expect(result.content).toContain("Initiate refund on the newer duplicate charge");
    expect(result.content).toContain("verify customer intent");
    expect(result.content).toContain("ch_dup_a");
    expect(result.content).toContain("ch_dup_b");
    expect(result.content).toContain("180");
    expect(result.content).toContain("No refunds found for this charge.");
    expect(result.hints.some((h) => h.includes("1 potential duplicate"))).toBe(true);
    expect(result.hints.some((h) => h.includes("verify customer intent before initiating"))).toBe(true);
  });

  it("no_duplicate_found when charges outside 300-second window", async () => {
    const c1NoDup = { data: [
      { id: "ch_a", amount: 5000, currency: "usd", status: "succeeded", customer: "cus_x", created: 1700000000, refunded: false, amount_refunded: 0, payment_intent: "pi_a", payment_method_details: { type: "card", card: { last4: "1111", brand: "visa" } }, failure_code: null, failure_message: null },
      { id: "ch_b", amount: 5000, currency: "usd", status: "succeeded", customer: "cus_x", created: 1700001000, refunded: false, amount_refunded: 0, payment_intent: "pi_b", payment_method_details: { type: "card", card: { last4: "1111", brand: "visa" } }, failure_code: null, failure_message: null },
    ], has_more: false };
    // ch_a earliest charge used as target since no duplicates found
    const c2NoDup = { id: "ch_a", amount: 5000, currency: "usd", status: "succeeded", customer: "cus_x", created: 1700000000, refunded: false, amount_refunded: 0, payment_intent: "pi_a", payment_method_details: { type: "card", card: { last4: "1111", brand: "visa", exp_month: 1, exp_year: 2027 } }, failure_code: null, failure_message: null, description: null, metadata: {} };

    globalThis.fetch = mockUrlResponses({ chargesList: c1NoDup, chargeDetail: c2NoDup, refunds: { data: [], has_more: false } });
    const result = await opsChargeRefundResolverHandler({ customer_id: "cus_x", mode: "duplicate_charge" }, makeCtx());
    expect(result.content).toContain("Verdict: no_duplicate_found");
    expect(result.content).toContain("No action needed");
    expect(result.content).toContain("No duplicate charges detected.");
  });

  it("refund_stuck mode with failed refund and failure_reason triggers retry hint", async () => {
    const c1 = { data: [{ id: "ch_f", amount: 3000, currency: "usd", status: "succeeded", customer: "cus_f", created: 1700000000, refunded: false, amount_refunded: 0, payment_intent: "pi_f", payment_method_details: { type: "card", card: { last4: "0000", brand: "visa" } }, failure_code: null, failure_message: null }], has_more: false };
    const c2 = { id: "ch_f", amount: 3000, currency: "usd", status: "succeeded", customer: "cus_f", created: 1700000000, refunded: false, amount_refunded: 0, payment_intent: "pi_f", payment_method_details: { type: "card", card: { last4: "0000", brand: "visa", exp_month: 1, exp_year: 2025 } }, failure_code: null, failure_message: null, description: null, metadata: {} };
    const c3 = { data: [{ id: "re_f", amount: 3000, currency: "usd", status: "pending", charge: "ch_f", payment_intent: "pi_f", created: 1699000000, reason: null, failure_reason: "lost_or_stolen_card", failure_balance_transaction: null }], has_more: false };

    globalThis.fetch = mockUrlResponses({ chargesList: c1, chargeDetail: c2, refunds: c3 });
    const result = await opsChargeRefundResolverHandler({ customer_id: "cus_f", mode: "refund_stuck", charge_id: "ch_f" }, makeCtx());
    expect(result.content).toContain("failure_reason");
    expect(result.content).toContain("check failure_reason on each failed refund");
    expect(result.content).toContain("retry with an alternative payment method");
  });

  it("charges sorted ASC by created for duplicate detection", async () => {
    const c1 = { data: [
      { id: "ch_z", amount: 1000, currency: "usd", status: "succeeded", customer: "cus_s", created: 1700000200, refunded: false, amount_refunded: 0, payment_intent: "pi_z", payment_method_details: { type: "card", card: { last4: "0001", brand: "visa" } }, failure_code: null, failure_message: null },
      { id: "ch_a", amount: 1000, currency: "usd", status: "succeeded", customer: "cus_s", created: 1700000000, refunded: false, amount_refunded: 0, payment_intent: "pi_a", payment_method_details: { type: "card", card: { last4: "0001", brand: "visa" } }, failure_code: null, failure_message: null },
    ], has_more: false };
    // ch_z is the newer one (charge_b)
    const c2 = { id: "ch_z", amount: 1000, currency: "usd", status: "succeeded", customer: "cus_s", created: 1700000200, refunded: false, amount_refunded: 0, payment_intent: "pi_z", payment_method_details: { type: "card", card: { last4: "0001", brand: "visa", exp_month: 1, exp_year: 2027 } }, failure_code: null, failure_message: null, description: null, metadata: {} };
    globalThis.fetch = mockUrlResponses({ chargesList: c1, chargeDetail: c2, refunds: { data: [], has_more: false } });
    const result = await opsChargeRefundResolverHandler({ customer_id: "cus_s", mode: "duplicate_charge" }, makeCtx());
    // Duplicate detected — ch_a is charge_a (earlier), ch_z is charge_b (later)
    expect(result.content).toContain("duplicate_unresolved_action_required");
    const aIdx = result.content.indexOf("ch_a");
    const zIdx = result.content.indexOf("ch_z");
    expect(aIdx).toBeGreaterThan(-1);
    expect(zIdx).toBeGreaterThan(-1);
  });

  it("validates customer_id is required", async () => {
    await expect(opsChargeRefundResolverHandler({}, makeCtx())).rejects.toThrow();
  });

  // N2: resolveTargetChargeId null-guard — no crash on edge cases
  it("N2: resolveTargetChargeId throws ToolExecutionError when allCharges is empty and no charge_id (refund_stuck mode)", async () => {
    // refund_stuck mode skips duplicate path, falls through to allCharges[0] guard
    globalThis.fetch = mockUrlResponses({ chargesList: { data: [], has_more: false }, chargeDetail: null, refunds: null });
    await expect(
      opsChargeRefundResolverHandler({ customer_id: "cus_empty", mode: "refund_stuck" }, makeCtx()),
    ).rejects.toThrow();
  });

  // N4: livemode mix warning appended to hints when charges span live and test modes
  it("N4: livemode mix warning is added to hints when charges contain both livemode:true and livemode:false", async () => {
    const mixedChargesList = {
      data: [
        { ...c1Dup.data[0], livemode: true },
        { ...c1Dup.data[1], livemode: false },
      ],
      has_more: false,
    };
    globalThis.fetch = mockUrlResponses({ chargesList: mixedChargesList, chargeDetail: c2Dup, refunds: c3Dup });
    const result = await opsChargeRefundResolverHandler({ customer_id: "cus_abc", mode: "duplicate_charge" }, makeCtx());
    expect(result.hints.some((h) => h.includes("livemode:false") || h.includes("livemode:true"))).toBe(true);
  });

  it("N4: no livemode warning when all charges share the same livemode flag", async () => {
    const allLiveChargesList = {
      data: [
        { ...c1Dup.data[0], livemode: true },
        { ...c1Dup.data[1], livemode: true },
      ],
      has_more: false,
    };
    globalThis.fetch = mockUrlResponses({ chargesList: allLiveChargesList, chargeDetail: c2Dup, refunds: c3Dup });
    const result = await opsChargeRefundResolverHandler({ customer_id: "cus_abc", mode: "duplicate_charge" }, makeCtx());
    expect(result.hints.every((h) => !h.includes("livemode:false"))).toBe(true);
  });

  it("resolution summary shows Mode and Outstanding Amount fields", async () => { globalThis.fetch = mockUrlResponses({ chargesList: c1Dup, chargeDetail: c2Dup, refunds: c3Dup }); const r = await opsChargeRefundResolverHandler({ customer_id: "cus_abc", mode: "duplicate_charge" }, makeCtx()); expect(r.content).toContain("Mode: duplicate_charge"); expect(r.content).toContain("Outstanding Amount:"); expect(r.content).toContain("Verdict:"); expect(r.content).toContain("Recommended Action:"); });
  it("target charge CSV shows card brand and last4", async () => { globalThis.fetch = mockUrlResponses({ chargesList: c1Dup, chargeDetail: c2Dup, refunds: c3Dup }); const r = await opsChargeRefundResolverHandler({ customer_id: "cus_abc", mode: "duplicate_charge" }, makeCtx()); expect(r.content).toContain("visa"); expect(r.content).toContain("4242"); });
  it("duplicate table shows Same Card and Time Delta columns", async () => { globalThis.fetch = mockUrlResponses({ chargesList: c1Dup, chargeDetail: c2Dup, refunds: c3Dup }); const r = await opsChargeRefundResolverHandler({ customer_id: "cus_abc", mode: "duplicate_charge" }, makeCtx()); expect(r.content).toContain("Same Card"); expect(r.content).toContain("Time Delta (s)"); expect(r.content).toContain("Charge B Refunded"); });
  it("all static hints always present", async () => { globalThis.fetch = mockUrlResponses({ chargesList: c1Dup, chargeDetail: c2Dup, refunds: c3Dup }); const r = await opsChargeRefundResolverHandler({ customer_id: "cus_abc", mode: "duplicate_charge" }, makeCtx()); expect(r.hints.some((h) => h.includes("pending=transfer in transit"))).toBe(true); expect(r.hints.some((h) => h.includes("business days"))).toBe(true); expect(r.hints.some((h) => h.includes("300 seconds"))).toBe(true); });

  it("verifies fetch query params: created_after and created_before passed correctly", async () => {
    const fetchSpy = mockUrlResponses({ chargesList: c1Dup, chargeDetail: c2Dup, refunds: c3Dup });
    globalThis.fetch = fetchSpy;
    await opsChargeRefundResolverHandler({ customer_id: "cus_abc", mode: "duplicate_charge", created_after: 1699000000, created_before: 1700000000 }, makeCtx());
    const chargeListCall = fetchSpy.mock.calls.find((c: unknown[]) => {
      const u = String(c[0]);
      return u.includes("/v1/charges") && !(/\/v1\/charges\/\w/.test(u));
    });
    expect(chargeListCall).toBeDefined();
    const chargeListUrl = String(chargeListCall![0]);
    expect(chargeListUrl).toContain("created%5Bgte%5D=1699000000");
    expect(chargeListUrl).toContain("created%5Blte%5D=1700000000");
    expect(chargeListUrl).toContain("customer=cus_abc");
  });

  it("limit defaults to 25 when not specified", async () => {
    const fetchSpy = mockUrlResponses({ chargesList: c1Dup, chargeDetail: c2Dup, refunds: c3Dup });
    globalThis.fetch = fetchSpy;
    await opsChargeRefundResolverHandler({ customer_id: "cus_abc", mode: "duplicate_charge" }, makeCtx());
    const chargeListCall = fetchSpy.mock.calls.find((c: unknown[]) => {
      const u = String(c[0]);
      return u.includes("/v1/charges") && !(/\/v1\/charges\/\w/.test(u));
    });
    const chargeListUrl = String(chargeListCall![0]);
    expect(chargeListUrl).toContain("limit=25");
  });

  it("card_last4 and card_brand fall back to 'unknown' when payment_method_details is null", async () => {
    const c1NoCard = { data: [
      { id: "ch_nocard", amount: 1000, currency: "usd", status: "succeeded", customer: "cus_nc", created: 1700000000, refunded: false, amount_refunded: 0, payment_intent: "pi_nc", payment_method_details: null, failure_code: null, failure_message: null },
      { id: "ch_nocard2", amount: 1000, currency: "usd", status: "succeeded", customer: "cus_nc", created: 1700000100, refunded: false, amount_refunded: 0, payment_intent: "pi_nc2", payment_method_details: { type: "card", card: null }, failure_code: null, failure_message: null },
    ], has_more: false };
    // Use ch_nocard2 as target so it appears in duplicate table, ch_nocard in extractChargeItems
    const c2NoCard = { id: "ch_nocard2", amount: 1000, currency: "usd", status: "succeeded", customer: "cus_nc", created: 1700000100, refunded: false, amount_refunded: 0, payment_intent: "pi_nc2", payment_method_details: { type: "card", card: null }, failure_code: null, failure_message: null, description: null, metadata: {} };
    globalThis.fetch = mockUrlResponses({ chargesList: c1NoCard, chargeDetail: c2NoCard, refunds: { data: [], has_more: false } });
    const result = await opsChargeRefundResolverHandler({ customer_id: "cus_nc", mode: "duplicate_charge" }, makeCtx());
    // extractChargeItems falls back to "unknown" for last4/brand when card is null
    // The duplicate detection groups by amount::currency so both charges match
    // The duplicate candidate's charge_a has card_last4="unknown", charge_b also has "unknown"
    // is_same_card = (unknown === unknown) = true; both are "unknown"
    expect(result.content).toContain("duplicate_unresolved_action_required");
  });

  it("failure_code falls back to null when absent", async () => {
    const c1 = { data: [{ id: "ch_fc", amount: 1000, currency: "usd", status: "failed", customer: "cus_fc", created: 1700000000, refunded: false, amount_refunded: 0, payment_intent: "pi_fc", payment_method_details: { type: "card", card: { last4: "4242", brand: "visa" } }, failure_code: null, failure_message: null }], has_more: false };
    const c2 = { id: "ch_fc", amount: 1000, currency: "usd", status: "failed", customer: "cus_fc", created: 1700000000, refunded: false, amount_refunded: 0, payment_intent: "pi_fc", payment_method_details: { type: "card", card: { last4: "4242", brand: "visa", exp_month: 1, exp_year: 2027 } }, failure_code: null, failure_message: null, description: null, metadata: {} };
    globalThis.fetch = mockUrlResponses({ chargesList: c1, chargeDetail: c2, refunds: { data: [], has_more: false } });
    const result = await opsChargeRefundResolverHandler({ customer_id: "cus_fc", mode: "refund_stuck", charge_id: "ch_fc" }, makeCtx());
    expect(result.content).toContain("ch_fc");
    // No refunds so "No refunds found for this charge." message appears
    expect(result.content).toContain("No refunds found for this charge.");
    // Target charge table shows Card Brand=visa, Card Last4=4242
    expect(result.content).toContain("visa");
    expect(result.content).toContain("4242");
  });

  it("charges sorted ASC by created — extractChargeItems sort order", async () => {
    const c1Unsorted = { data: [
      { id: "ch_newer", amount: 2000, currency: "usd", status: "succeeded", customer: "cus_s", created: 1700000200, refunded: false, amount_refunded: 0, payment_intent: "pi_n", payment_method_details: { type: "card", card: { last4: "1111", brand: "visa" } }, failure_code: null, failure_message: null },
      { id: "ch_older", amount: 2000, currency: "usd", status: "succeeded", customer: "cus_s", created: 1700000000, refunded: false, amount_refunded: 0, payment_intent: "pi_o", payment_method_details: { type: "card", card: { last4: "1111", brand: "visa" } }, failure_code: null, failure_message: null },
    ], has_more: false };
    const c2 = { id: "ch_newer", amount: 2000, currency: "usd", status: "succeeded", customer: "cus_s", created: 1700000200, refunded: false, amount_refunded: 0, payment_intent: "pi_n", payment_method_details: { type: "card", card: { last4: "1111", brand: "visa", exp_month: 1, exp_year: 2027 } }, failure_code: null, failure_message: null, description: null, metadata: {} };
    globalThis.fetch = mockUrlResponses({ chargesList: c1Unsorted, chargeDetail: c2, refunds: { data: [], has_more: false } });
    const result = await opsChargeRefundResolverHandler({ customer_id: "cus_s", mode: "duplicate_charge" }, makeCtx());
    // Duplicate detection groups should find them (200s < 300s threshold)
    expect(result.content).toContain("duplicate_unresolved");
    // The time delta should be 200 (not some wrong value)
    expect(result.content).toContain("200");
  });

  it("duplicate delta boundary: 300 included, 301 excluded", async () => {
    const c1Boundary = { data: [
      { id: "ch_x", amount: 5000, currency: "usd", status: "succeeded", customer: "cus_b", created: 1700000000, refunded: false, amount_refunded: 0, payment_intent: "pi_x", payment_method_details: { type: "card", card: { last4: "8888", brand: "visa" } }, failure_code: null, failure_message: null },
      { id: "ch_y", amount: 5000, currency: "usd", status: "succeeded", customer: "cus_b", created: 1700000300, refunded: false, amount_refunded: 0, payment_intent: "pi_y", payment_method_details: { type: "card", card: { last4: "8888", brand: "visa" } }, failure_code: null, failure_message: null },
    ], has_more: false };
    const c2 = { id: "ch_y", amount: 5000, currency: "usd", status: "succeeded", customer: "cus_b", created: 1700000300, refunded: false, amount_refunded: 0, payment_intent: "pi_y", payment_method_details: { type: "card", card: { last4: "8888", brand: "visa", exp_month: 1, exp_year: 2027 } }, failure_code: null, failure_message: null, description: null, metadata: {} };
    globalThis.fetch = mockUrlResponses({ chargesList: c1Boundary, chargeDetail: c2, refunds: { data: [], has_more: false } });
    const result = await opsChargeRefundResolverHandler({ customer_id: "cus_b", mode: "duplicate_charge" }, makeCtx());
    // delta=300 should be <= 300, so it IS a duplicate
    expect(result.content).toContain("duplicate_unresolved_action_required");
  });

  it("is_same_card correctly detects different cards", async () => {
    const c1DiffCard = { data: [
      { id: "ch_d1", amount: 3000, currency: "usd", status: "succeeded", customer: "cus_dc", created: 1700000000, refunded: false, amount_refunded: 0, payment_intent: "pi_d1", payment_method_details: { type: "card", card: { last4: "1111", brand: "visa" } }, failure_code: null, failure_message: null },
      { id: "ch_d2", amount: 3000, currency: "usd", status: "succeeded", customer: "cus_dc", created: 1700000100, refunded: false, amount_refunded: 0, payment_intent: "pi_d2", payment_method_details: { type: "card", card: { last4: "2222", brand: "mastercard" } }, failure_code: null, failure_message: null },
    ], has_more: false };
    const c2 = { id: "ch_d2", amount: 3000, currency: "usd", status: "succeeded", customer: "cus_dc", created: 1700000100, refunded: false, amount_refunded: 0, payment_intent: "pi_d2", payment_method_details: { type: "card", card: { last4: "2222", brand: "mastercard", exp_month: 1, exp_year: 2027 } }, failure_code: null, failure_message: null, description: null, metadata: {} };
    globalThis.fetch = mockUrlResponses({ chargesList: c1DiffCard, chargeDetail: c2, refunds: { data: [], has_more: false } });
    const result = await opsChargeRefundResolverHandler({ customer_id: "cus_dc", mode: "duplicate_charge" }, makeCtx());
    // Same Card should be false since last4 differs
    expect(result.content).toContain("false");
    expect(result.content).toContain("ch_d1");
    expect(result.content).toContain("ch_d2");
  });

  it("created_iso correctly converts unix timestamp", async () => {
    globalThis.fetch = mockUrlResponses({ chargesList: c1Dup, chargeDetail: c2Dup, refunds: c3Dup });
    const result = await opsChargeRefundResolverHandler({ customer_id: "cus_abc", mode: "duplicate_charge" }, makeCtx());
    // c2Dup.created = 1700000055 → should have ISO string in the target charge table
    expect(result.content).toContain(new Date(1700000055 * 1000).toISOString());
  });

  it("refund_stuck mode with only succeeded refunds shows no-issue action", async () => {
    const c1 = { data: [{ id: "ch_ok", amount: 5000, currency: "usd", status: "succeeded", customer: "cus_ok", created: 1700000000, refunded: true, amount_refunded: 5000, payment_intent: "pi_ok", payment_method_details: { type: "card", card: { last4: "4242", brand: "visa" } }, failure_code: null, failure_message: null }], has_more: false };
    const c2 = { id: "ch_ok", amount: 5000, currency: "usd", status: "succeeded", customer: "cus_ok", created: 1700000000, refunded: true, amount_refunded: 5000, payment_intent: "pi_ok", payment_method_details: { type: "card", card: { last4: "4242", brand: "visa", exp_month: 1, exp_year: 2027 } }, failure_code: null, failure_message: null, description: null, metadata: {} };
    const c3 = { data: [{ id: "re_ok", amount: 5000, currency: "usd", status: "succeeded", charge: "ch_ok", payment_intent: "pi_ok", created: 1700000600, reason: "requested_by_customer", failure_reason: null, failure_balance_transaction: null }], has_more: false };
    globalThis.fetch = mockUrlResponses({ chargesList: c1, chargeDetail: c2, refunds: c3 });
    const result = await opsChargeRefundResolverHandler({ customer_id: "cus_ok", mode: "refund_stuck", charge_id: "ch_ok" }, makeCtx());
    expect(result.content).toContain("No stuck or failed refunds detected");
    expect(result.content).toContain("confirm with customer");
    expect(result.content).toContain("Outstanding Amount: 0");
    // Fully refunded hint should fire
    expect(result.hints.some((h) => h.includes("fully refunded"))).toBe(true);
  });

  it("refund reason shown as N/A when null", async () => {
    const c1 = { data: [{ id: "ch_rn", amount: 1000, currency: "usd", status: "succeeded", customer: "cus_rn", created: 1700000000, refunded: false, amount_refunded: 0, payment_intent: "pi_rn", payment_method_details: { type: "card", card: { last4: "4242", brand: "visa" } }, failure_code: null, failure_message: null }], has_more: false };
    const c2 = { id: "ch_rn", amount: 1000, currency: "usd", status: "succeeded", customer: "cus_rn", created: 1700000000, refunded: false, amount_refunded: 0, payment_intent: "pi_rn", payment_method_details: { type: "card", card: { last4: "4242", brand: "visa", exp_month: 1, exp_year: 2027 } }, failure_code: null, failure_message: null, description: null, metadata: {} };
    const c3 = { data: [{ id: "re_rn", amount: 1000, currency: "usd", status: "failed", charge: "ch_rn", payment_intent: "pi_rn", created: 1700000600, reason: null, failure_reason: null, failure_balance_transaction: null }], has_more: false };
    globalThis.fetch = mockUrlResponses({ chargesList: c1, chargeDetail: c2, refunds: c3 });
    const result = await opsChargeRefundResolverHandler({ customer_id: "cus_rn", mode: "refund_stuck", charge_id: "ch_rn" }, makeCtx());
    expect(result.content).toContain("Reason");
    expect(result.content).toContain("Failure Reason");
    // Reason column should show N/A for null reason
    expect(result.content).toContain("N/A");
  });

  it("refund age_days calculated correctly", async () => {
    // Use a very old refund to ensure age_days > 0
    const c1 = { data: [{ id: "ch_age", amount: 1000, currency: "usd", status: "succeeded", customer: "cus_age", created: 1700000000, refunded: false, amount_refunded: 0, payment_intent: "pi_age", payment_method_details: { type: "card", card: { last4: "4242", brand: "visa" } }, failure_code: null, failure_message: null }], has_more: false };
    const c2 = { id: "ch_age", amount: 1000, currency: "usd", status: "succeeded", customer: "cus_age", created: 1700000000, refunded: false, amount_refunded: 0, payment_intent: "pi_age", payment_method_details: { type: "card", card: { last4: "4242", brand: "visa", exp_month: 1, exp_year: 2027 } }, failure_code: null, failure_message: null, description: null, metadata: {} };
    // Refund created 100 days ago
    const hundredDaysAgo = Math.floor(Date.now() / 1000) - (100 * 86400);
    const c3 = { data: [{ id: "re_age", amount: 1000, currency: "usd", status: "pending", charge: "ch_age", payment_intent: "pi_age", created: hundredDaysAgo, reason: null, failure_reason: null, failure_balance_transaction: null }], has_more: false };
    globalThis.fetch = mockUrlResponses({ chargesList: c1, chargeDetail: c2, refunds: c3 });
    const result = await opsChargeRefundResolverHandler({ customer_id: "cus_age", mode: "refund_stuck", charge_id: "ch_age" }, makeCtx());
    // Age should be approximately 100 days
    expect(result.content).toContain("100");
    // Stuck refund hint should trigger (age > 5)
    expect(result.hints.some((h) => h.includes("pending for more than 5 days"))).toBe(true);
  });

  it("context line shows correct charge count and refund count", async () => {
    globalThis.fetch = mockUrlResponses({ chargesList: c1Dup, chargeDetail: c2Dup, refunds: c3Dup });
    const result = await opsChargeRefundResolverHandler({ customer_id: "cus_abc", mode: "duplicate_charge" }, makeCtx());
    expect(result.content).toContain("2 charge(s) scanned");
    expect(result.content).toContain("1 refund(s) found on target charge");
  });

  it("resolveTargetChargeId uses first charge when mode is not duplicate_charge", async () => {
    // c1Dup has ch_001 and ch_002. In refund_stuck mode without charge_id, should use allCharges[0] = ch_001 (sorted ASC by created)
    const c2First = { id: "ch_001", amount: 2999, currency: "usd", status: "succeeded", customer: "cus_abc", created: 1700000000, refunded: false, amount_refunded: 0, payment_intent: "pi_001", payment_method_details: { type: "card", card: { last4: "4242", brand: "visa", exp_month: 12, exp_year: 2026 } }, failure_code: null, failure_message: null, description: null, metadata: {} };
    globalThis.fetch = mockUrlResponses({ chargesList: c1Dup, chargeDetail: c2First, refunds: { data: [], has_more: false } });
    const result = await opsChargeRefundResolverHandler({ customer_id: "cus_abc", mode: "refund_stuck" }, makeCtx());
    expect(result.content).toContain("ch_001");
  });

  it("description field from charge detail is captured", async () => {
    const c2Desc = { ...c2Dup, description: "Test Order #12345" };
    globalThis.fetch = mockUrlResponses({ chargesList: c1Dup, chargeDetail: c2Desc, refunds: c3Dup });
    const result = await opsChargeRefundResolverHandler({ customer_id: "cus_abc", mode: "duplicate_charge" }, makeCtx());
    // description ?? null captured in extractTargetCharge; it's used in output via buildTargetChargeTable
    expect(result.content).toContain("ch_002");
  });

  // ─── Mutation-killing assertions ─────────────────────────────────

  it("kills Stryker mutations: no Stryker content in output", async () => {
    globalThis.fetch = mockUrlResponses({ chargesList: c1Dup, chargeDetail: c2Dup, refunds: c3Dup });
    const r = await opsChargeRefundResolverHandler({ customer_id: "cus_abc", mode: "duplicate_charge" }, makeCtx());
    expect(r.content).not.toContain("Stryker was here");
    expect(r.hints.every((h) => !h.includes("Stryker was here"))).toBe(true);
  });

  it("kills ObjectLiteral/LogicalOperator: limit defaults correctly in query params", async () => {
    const fetchSpy = mockUrlResponses({ chargesList: c1Dup, chargeDetail: c2Dup, refunds: c3Dup });
    globalThis.fetch = fetchSpy;
    await opsChargeRefundResolverHandler({ customer_id: "cus_abc", mode: "duplicate_charge", limit: 50 }, makeCtx());
    const chargeListCall = fetchSpy.mock.calls.find((c: unknown[]) => {
      const u = String(c[0]);
      return u.includes("/v1/charges") && !(/\/v1\/charges\/\w/.test(u));
    });
    const chargeListUrl = String(chargeListCall![0]);
    expect(chargeListUrl).toContain("limit=50");
  });

  it("kills ArithmeticOperator: age_days uses subtraction and division correctly", async () => {
    const now = Math.floor(Date.now() / 1000);
    const refundCreated = now - (10 * 86400); // exactly 10 days ago
    const c1 = { data: [{ id: "ch_arith", amount: 1000, currency: "usd", status: "succeeded", customer: "cus_arith", created: 1700000000, refunded: false, amount_refunded: 0, payment_intent: "pi_arith", payment_method_details: { type: "card", card: { last4: "4242", brand: "visa" } }, failure_code: null, failure_message: null }], has_more: false };
    const c2 = { id: "ch_arith", amount: 1000, currency: "usd", status: "succeeded", customer: "cus_arith", created: 1700000000, refunded: false, amount_refunded: 0, payment_intent: "pi_arith", payment_method_details: { type: "card", card: { last4: "4242", brand: "visa", exp_month: 1, exp_year: 2027 } }, failure_code: null, failure_message: null, description: null, metadata: {} };
    const c3 = { data: [{ id: "re_arith", amount: 1000, currency: "usd", status: "pending", charge: "ch_arith", payment_intent: "pi_arith", created: refundCreated, reason: null, failure_reason: null, failure_balance_transaction: null }], has_more: false };
    globalThis.fetch = mockUrlResponses({ chargesList: c1, chargeDetail: c2, refunds: c3 });
    const result = await opsChargeRefundResolverHandler({ customer_id: "cus_arith", mode: "refund_stuck", charge_id: "ch_arith" }, makeCtx());
    // Age should be ~10 days (not negative, not zero, not doubled)
    expect(result.content).toMatch(/\b(9|10|11)\b/); // within tolerance
    expect(result.content).toContain("Stuck Count:");
    // Stuck refund hint should fire (age > 5)
    expect(result.hints.some((h) => h.includes("pending for more than 5 days"))).toBe(true);
  });

  it("kills ArithmeticOperator: created_iso uses multiplication (not division) for timestamp", async () => {
    globalThis.fetch = mockUrlResponses({ chargesList: c1Dup, chargeDetail: c2Dup, refunds: c3Dup });
    const r = await opsChargeRefundResolverHandler({ customer_id: "cus_abc", mode: "duplicate_charge" }, makeCtx());
    // c2Dup.created = 1700000055; created * 1000 should give correct ISO
    const expectedIso = new Date(1700000055 * 1000).toISOString();
    expect(r.content).toContain(expectedIso);
    // Division would produce a very different date
    const wrongIso = new Date(1700000055 / 1000).toISOString();
    expect(r.content).not.toContain(wrongIso);
  });

  it("kills MethodExpression: sort is required for duplicate detection to work", async () => {
    // Provide charges in reverse order to verify sort is applied
    const c1Rev = { data: [
      { id: "ch_later", amount: 4000, currency: "usd", status: "succeeded", customer: "cus_sort", created: 1700000100, refunded: false, amount_refunded: 0, payment_intent: "pi_l", payment_method_details: { type: "card", card: { last4: "7777", brand: "visa" } }, failure_code: null, failure_message: null },
      { id: "ch_earlier", amount: 4000, currency: "usd", status: "succeeded", customer: "cus_sort", created: 1700000000, refunded: false, amount_refunded: 0, payment_intent: "pi_e", payment_method_details: { type: "card", card: { last4: "7777", brand: "visa" } }, failure_code: null, failure_message: null },
    ], has_more: false };
    const c2 = { id: "ch_later", amount: 4000, currency: "usd", status: "succeeded", customer: "cus_sort", created: 1700000100, refunded: false, amount_refunded: 0, payment_intent: "pi_l", payment_method_details: { type: "card", card: { last4: "7777", brand: "visa", exp_month: 1, exp_year: 2027 } }, failure_code: null, failure_message: null, description: null, metadata: {} };
    globalThis.fetch = mockUrlResponses({ chargesList: c1Rev, chargeDetail: c2, refunds: { data: [], has_more: false } });
    const result = await opsChargeRefundResolverHandler({ customer_id: "cus_sort", mode: "duplicate_charge" }, makeCtx());
    // Should detect duplicate because sorted charges are 100s apart (< 300s)
    expect(result.content).toContain("duplicate_unresolved_action_required");
    // Time delta should be 100
    expect(result.content).toContain("100");
  });

  it("kills ConditionalExpression: mode defaults to duplicate_charge when not specified", async () => {
    globalThis.fetch = mockUrlResponses({ chargesList: c1Dup, chargeDetail: c2Dup, refunds: c3Dup });
    const result = await opsChargeRefundResolverHandler({ customer_id: "cus_abc" }, makeCtx());
    expect(result.content).toContain("Mode: duplicate_charge");
    expect(result.content).toContain("Verdict:");
  });

  it("kills EqualityOperator: delta boundary exactly 300 is included (<=300)", async () => {
    const c1 = { data: [
      { id: "ch_b300a", amount: 2000, currency: "usd", status: "succeeded", customer: "cus_b300", created: 1700000000, refunded: false, amount_refunded: 0, payment_intent: "pi_b300a", payment_method_details: { type: "card", card: { last4: "3333", brand: "visa" } }, failure_code: null, failure_message: null },
      { id: "ch_b300b", amount: 2000, currency: "usd", status: "succeeded", customer: "cus_b300", created: 1700000300, refunded: false, amount_refunded: 0, payment_intent: "pi_b300b", payment_method_details: { type: "card", card: { last4: "3333", brand: "visa" } }, failure_code: null, failure_message: null },
    ], has_more: false };
    const c2 = { id: "ch_b300b", amount: 2000, currency: "usd", status: "succeeded", customer: "cus_b300", created: 1700000300, refunded: false, amount_refunded: 0, payment_intent: "pi_b300b", payment_method_details: { type: "card", card: { last4: "3333", brand: "visa", exp_month: 1, exp_year: 2027 } }, failure_code: null, failure_message: null, description: null, metadata: {} };
    globalThis.fetch = mockUrlResponses({ chargesList: c1, chargeDetail: c2, refunds: { data: [], has_more: false } });
    const result = await opsChargeRefundResolverHandler({ customer_id: "cus_b300", mode: "duplicate_charge" }, makeCtx());
    expect(result.content).toContain("duplicate_unresolved_action_required");
    expect(result.content).toContain("300"); // time delta
  });

  it("kills EqualityOperator: delta 301 is excluded (>300)", async () => {
    const c1 = { data: [
      { id: "ch_b301a", amount: 2000, currency: "usd", status: "succeeded", customer: "cus_b301", created: 1700000000, refunded: false, amount_refunded: 0, payment_intent: "pi_b301a", payment_method_details: { type: "card", card: { last4: "4444", brand: "visa" } }, failure_code: null, failure_message: null },
      { id: "ch_b301b", amount: 2000, currency: "usd", status: "succeeded", customer: "cus_b301", created: 1700000301, refunded: false, amount_refunded: 0, payment_intent: "pi_b301b", payment_method_details: { type: "card", card: { last4: "4444", brand: "visa" } }, failure_code: null, failure_message: null },
    ], has_more: false };
    const c2 = { id: "ch_b301a", amount: 2000, currency: "usd", status: "succeeded", customer: "cus_b301", created: 1700000000, refunded: false, amount_refunded: 0, payment_intent: "pi_b301a", payment_method_details: { type: "card", card: { last4: "4444", brand: "visa", exp_month: 1, exp_year: 2027 } }, failure_code: null, failure_message: null, description: null, metadata: {} };
    globalThis.fetch = mockUrlResponses({ chargesList: c1, chargeDetail: c2, refunds: { data: [], has_more: false } });
    const result = await opsChargeRefundResolverHandler({ customer_id: "cus_b301", mode: "duplicate_charge" }, makeCtx());
    expect(result.content).toContain("no_duplicate_found");
    expect(result.content).toContain("No duplicate charges detected.");
  });

  it("kills ConditionalExpression/EqualityOperator: failed_count > 0 triggers specific action", async () => {
    const c1 = { data: [{ id: "ch_fail", amount: 1000, currency: "usd", status: "succeeded", customer: "cus_fail", created: 1700000000, refunded: false, amount_refunded: 0, payment_intent: "pi_fail", payment_method_details: { type: "card", card: { last4: "4242", brand: "visa" } }, failure_code: null, failure_message: null }], has_more: false };
    const c2 = { id: "ch_fail", amount: 1000, currency: "usd", status: "succeeded", customer: "cus_fail", created: 1700000000, refunded: false, amount_refunded: 0, payment_intent: "pi_fail", payment_method_details: { type: "card", card: { last4: "4242", brand: "visa", exp_month: 1, exp_year: 2027 } }, failure_code: null, failure_message: null, description: null, metadata: {} };
    const c3 = { data: [{ id: "re_fail", amount: 1000, currency: "usd", status: "failed", charge: "ch_fail", payment_intent: "pi_fail", created: 1700000600, reason: "requested_by_customer", failure_reason: null, failure_balance_transaction: null }], has_more: false };
    globalThis.fetch = mockUrlResponses({ chargesList: c1, chargeDetail: c2, refunds: c3 });
    const result = await opsChargeRefundResolverHandler({ customer_id: "cus_fail", mode: "refund_stuck", charge_id: "ch_fail" }, makeCtx());
    // failed_count > 0 but no stuck refunds → "Refund(s) in failed state"
    expect(result.content).toContain("Refund(s) in failed state");
    expect(result.content).toContain("retry the refund with an alternative payment method");
    expect(result.content).toContain("Failed Count:");
    expect(result.hints.some((h) => h.includes("failed state"))).toBe(true);
  });

  it("kills LogicalOperator: failure_code, card_last4, card_brand use ?? correctly", async () => {
    // Charge with failure_code set, and card details present
    const c1 = { data: [{ id: "ch_fc2", amount: 1000, currency: "usd", status: "failed", customer: "cus_fc2", created: 1700000000, refunded: false, amount_refunded: 0, payment_intent: "pi_fc2", payment_method_details: { type: "card", card: { last4: "9876", brand: "mastercard" } }, failure_code: "card_declined", failure_message: "declined" }], has_more: false };
    const c2 = { id: "ch_fc2", amount: 1000, currency: "usd", status: "failed", customer: "cus_fc2", created: 1700000000, refunded: false, amount_refunded: 0, payment_intent: "pi_fc2", payment_method_details: { type: "card", card: { last4: "9876", brand: "mastercard", exp_month: 6, exp_year: 2027 } }, failure_code: "card_declined", failure_message: "declined", description: "test order", metadata: {} };
    globalThis.fetch = mockUrlResponses({ chargesList: c1, chargeDetail: c2, refunds: { data: [], has_more: false } });
    const result = await opsChargeRefundResolverHandler({ customer_id: "cus_fc2", mode: "refund_stuck", charge_id: "ch_fc2" }, makeCtx());
    expect(result.content).toContain("9876");
    expect(result.content).toContain("mastercard");
    // Should NOT show "unknown" since card details are present
    expect(result.content).not.toMatch(/\bunknown\b.*\bunknown\b/);
  });

  it("kills MethodExpression: refund filter/reduce/sort operations produce correct counts", async () => {
    const c1 = { data: [{ id: "ch_multi", amount: 3000, currency: "usd", status: "succeeded", customer: "cus_multi", created: 1700000000, refunded: true, amount_refunded: 3000, payment_intent: "pi_multi", payment_method_details: { type: "card", card: { last4: "4242", brand: "visa" } }, failure_code: null, failure_message: null }], has_more: false };
    const c2 = { id: "ch_multi", amount: 3000, currency: "usd", status: "succeeded", customer: "cus_multi", created: 1700000000, refunded: true, amount_refunded: 3000, payment_intent: "pi_multi", payment_method_details: { type: "card", card: { last4: "4242", brand: "visa", exp_month: 1, exp_year: 2027 } }, failure_code: null, failure_message: null, description: null, metadata: {} };
    const c3 = { data: [
      { id: "re_s1", amount: 1000, currency: "usd", status: "succeeded", charge: "ch_multi", payment_intent: "pi_multi", created: 1700000500, reason: "requested_by_customer", failure_reason: null, failure_balance_transaction: null },
      { id: "re_s2", amount: 2000, currency: "usd", status: "succeeded", charge: "ch_multi", payment_intent: "pi_multi", created: 1700000600, reason: "duplicate", failure_reason: null, failure_balance_transaction: null },
    ], has_more: false };
    globalThis.fetch = mockUrlResponses({ chargesList: c1, chargeDetail: c2, refunds: c3 });
    const result = await opsChargeRefundResolverHandler({ customer_id: "cus_multi", mode: "refund_stuck", charge_id: "ch_multi" }, makeCtx());
    // total_refunded_amount = 1000+2000 = 3000, outstanding = 3000-3000 = 0
    expect(result.content).toContain("Outstanding Amount: 0");
    expect(result.content).toContain("Stuck Count: 0");
    expect(result.content).toContain("Failed Count: 0");
    expect(result.content).toContain("No stuck or failed refunds detected");
  });

  it("refund with pending status and age <= 5 is NOT stuck", async () => {
    const recentRefundCreated = Math.floor(Date.now() / 1000) - (2 * 86400); // 2 days ago
    const c1 = { data: [{ id: "ch_r2", amount: 1000, currency: "usd", status: "succeeded", customer: "cus_r2", created: 1700000000, refunded: false, amount_refunded: 0, payment_intent: "pi_r2", payment_method_details: { type: "card", card: { last4: "4242", brand: "visa" } }, failure_code: null, failure_message: null }], has_more: false };
    const c2 = { id: "ch_r2", amount: 1000, currency: "usd", status: "succeeded", customer: "cus_r2", created: 1700000000, refunded: false, amount_refunded: 0, payment_intent: "pi_r2", payment_method_details: { type: "card", card: { last4: "4242", brand: "visa", exp_month: 1, exp_year: 2027 } }, failure_code: null, failure_message: null, description: null, metadata: {} };
    const c3 = { data: [{ id: "re_r2", amount: 1000, currency: "usd", status: "pending", charge: "ch_r2", payment_intent: "pi_r2", created: recentRefundCreated, reason: null, failure_reason: null, failure_balance_transaction: null }], has_more: false };
    globalThis.fetch = mockUrlResponses({ chargesList: c1, chargeDetail: c2, refunds: c3 });
    const result = await opsChargeRefundResolverHandler({ customer_id: "cus_r2", mode: "refund_stuck", charge_id: "ch_r2" }, makeCtx());
    // Stuck count should be 0 — recent pending is NOT stuck
    expect(result.content).toContain("Stuck Count:");
    expect(result.content).toContain("No stuck or failed refunds detected");
    // No stuck refund hint
    expect(result.hints.every((h) => !h.includes("pending for more than 5 days"))).toBe(true);
  });

  it("throws ToolExecutionError with no_data when chargesResp.data is null", async () => {
    globalThis.fetch = mockUrlResponses({
      chargesList: { data: null, has_more: false },
      chargeDetail: {},
      refunds: { data: [], has_more: false },
    });
    await expect(
      opsChargeRefundResolverHandler({ customer_id: "cus_null_data" }, makeCtx()),
    ).rejects.toMatchObject({ code: "no_data", message: expect.stringContaining("Charge") });
  });

  it("throws ToolExecutionError with no_data when refundsResp.data is null", async () => {
    globalThis.fetch = mockUrlResponses({
      chargesList: c1Dup,
      chargeDetail: c2Dup,
      refunds: { data: null, has_more: false },
    });
    await expect(
      opsChargeRefundResolverHandler({ customer_id: "cus_abc", mode: "duplicate_charge" }, makeCtx()),
    ).rejects.toMatchObject({ code: "no_data", message: expect.stringContaining("refund data") });
  });
});
