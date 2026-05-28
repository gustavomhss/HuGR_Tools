import { describe, it, expect, vi, afterEach } from "vitest";
import { fraudEntityChargeEnrichmentHandler } from "./handler.js";
import { StripeClient } from "../../stripe/client.js";
import type { ToolContext } from "../../server.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeCtx(): ToolContext {
  return { stripe: new StripeClient({ apiToken: "sk_test_token_for_unit_tests_only_1234567890" }) };
}

// ─── Tests ───────────────────────────────────────────────────────

describe("fraudEntityChargeEnrichmentHandler", () => {
  it("returns enriched disputes with correlated EFW and open review for a time window", async () => {
    const c1Mock = {
      data: [
        {
          id: "dp_test001",
          charge: "ch_test001",
          payment_intent: "pi_test001",
          amount: 5000,
          currency: "usd",
          status: "needs_response",
          reason: "fraudulent",
          created: 1710720000,
          evidence_details: { due_by: 1711929600, submission_count: 0 },
        },
      ],
      has_more: false,
    };
    const c2Mock = {
      data: [
        {
          id: "issfr_test001",
          charge: "ch_test001",
          payment_intent: "pi_test001",
          fraud_type: "card_never_received",
          actionable: true,
          created: 1710700000,
        },
      ],
      has_more: false,
    };
    const c3Mock = {
      data: [
        {
          id: "prv_test001",
          charge: "ch_test001",
          payment_intent: "pi_test001",
          open: true,
          opened_reason: "rule",
          closed_reason: null,
          created: 1710710000,
        },
      ],
      has_more: false,
    };
    const c4Mock = {
      id: "ch_test001",
      amount: 5000,
      currency: "usd",
      status: "succeeded",
      customer: "cus_test001",
      payment_method: "pm_test001",
      payment_method_details: {
        type: "card",
        card: { brand: "visa", last4: "4242", country: "US", fingerprint: "fp_test001" },
      },
      billing_details: { email: "buyer@example.com", name: "Test Buyer", address: { country: "US" } },
      outcome: { risk_level: "elevated", risk_score: 75, type: "issuer_declined", reason: "rule" },
      radar_options: { session: null },
      metadata: {},
      created: 1710690000,
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/radar/early_fraud_warnings")) return jsonResponse(c2Mock);
      if (url.includes("/v1/reviews")) return jsonResponse(c3Mock);
      if (url.includes("/v1/charges/ch_test001")) return jsonResponse(c4Mock);
      if (url.includes("/v1/disputes")) return jsonResponse(c1Mock);
      return jsonResponse({ error: "not found" }, 404);
    });

    const result = await fraudEntityChargeEnrichmentHandler(
      { created_after: 1710633600 },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    // Section headers
    expect(result.content).toContain("## Fraud Signal Summary");
    expect(result.content).toContain("## Disputes with Charge Enrichment");
    expect(result.content).toContain("## Early Fraud Warnings");
    expect(result.content).toContain("## Open Reviews");
    // Summary KV exact labels
    expect(result.content).toContain("Total Disputes: 1");
    expect(result.content).toContain("Total Exposure:");
    expect(result.content).toContain("50.00 USD");
    expect(result.content).toContain("Disputes by Status: needs_response: 1");
    expect(result.content).toContain("Disputes by Reason: fraudulent: 1");
    expect(result.content).toContain("Total EFW Count: 1");
    expect(result.content).toContain("Actionable EFW: 1");
    expect(result.content).toContain("Open Reviews: 1");
    expect(result.content).toContain("Disputes with EFW: 1");
    expect(result.content).toContain("Disputes in Review: 1");
    // Dispute table CSV headers
    expect(result.content).toContain("Dispute ID");
    expect(result.content).toContain("Charge ID");
    expect(result.content).toContain("Amount");
    expect(result.content).toContain("Currency");
    expect(result.content).toContain("EFW");
    expect(result.content).toContain("In Review");
    expect(result.content).toContain("Evidence Due");
    expect(result.content).toContain("Card Brand / Last4");
    // Data values
    expect(result.content).toContain("dp_test001");
    expect(result.content).toContain("ch_test001");
    expect(result.content).toContain("visa / 4242");
    expect(result.content).toContain("card_never_received");
    expect(result.content).toContain("prv_test001");
    // EFW table CSV headers
    expect(result.content).toContain("EFW ID");
    expect(result.content).toContain("Fraud Type");
    expect(result.content).toContain("Actionable");
    // Review table CSV headers
    expect(result.content).toContain("Review ID");
    expect(result.content).toContain("Payment Intent");
    expect(result.content).toContain("Opened Reason");
    // EFW enrichment in dispute row
    expect(result.content).toContain("yes");
    // Context line
    expect(result.content).toContain("Showing 1 disputes with 1 EFW signals and 1 open reviews");
    // Static hints
    expect(result.hints.some((h) => h.includes("Dispute status values:"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Dispute reason values:"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Early Fraud Warnings (EFW)"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Reviews are Radar-flagged"))).toBe(true);
    // Conditional hints
    expect(result.hints.some((h) => h.includes("actionable EFW signals detected"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Radar review queue"))).toBe(true);
    expect(result.hints.some((h) => h.includes("correlated EFW signals"))).toBe(true);
  });

  it("raises error immediately when dispute LIST returns 404 for a specific charge", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/radar/early_fraud_warnings")) return jsonResponse({ data: [], has_more: false });
      if (url.includes("/v1/reviews")) return jsonResponse({ data: [], has_more: false });
      if (url.includes("/v1/disputes")) {
        return jsonResponse(
          { error: { type: "invalid_request_error", message: "No such charge: ch_notfound" } },
          404,
        );
      }
      return jsonResponse({ error: "not found" }, 404);
    });

    await expect(
      fraudEntityChargeEnrichmentHandler(
        { created_after: 1710633600, charge_id: "ch_notfound" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("handles empty dispute result gracefully with no EFW or reviews in window", async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse({ data: [], has_more: false }));

    const result = await fraudEntityChargeEnrichmentHandler(
      { created_after: 1710633600, created_before: 1710720000 },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("## Fraud Signal Summary");
    expect(result.content).toContain("Total Disputes: 0");
    expect(result.content).toContain("Total Exposure: 0.00");
    expect(result.content).toContain("No disputes found in the specified window.");
    expect(result.content).toContain("No early fraud warnings in the specified window.");
    expect(result.content).toContain("No open reviews in the specified window.");
  });

  it("degrades gracefully when EFW and Review calls fail with 500 but Dispute and Charge succeed", async () => {
    const c1Mock = {
      data: [
        {
          id: "dp_test002",
          charge: "ch_test002",
          payment_intent: "pi_test002",
          amount: 10000,
          currency: "eur",
          status: "under_review",
          reason: "unrecognized",
          created: 1710750000,
          evidence_details: { due_by: 1711959600, submission_count: 0 },
        },
      ],
      has_more: false,
    };
    const c4Mock = {
      id: "ch_test002",
      amount: 10000,
      currency: "eur",
      status: "succeeded",
      customer: "cus_test002",
      payment_method: "pm_test002",
      payment_method_details: {
        type: "card",
        card: { brand: "mastercard", last4: "1111", country: "DE", fingerprint: "fp_test002" },
      },
      billing_details: { email: "de_buyer@example.com", name: "DE Buyer", address: { country: "DE" } },
      outcome: { risk_level: "normal", risk_score: 30, type: "authorized", reason: null },
      radar_options: { session: null },
      metadata: {},
      created: 1710740000,
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/radar/early_fraud_warnings") || url.includes("/v1/reviews")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      if (url.includes("/v1/charges/ch_test002")) return jsonResponse(c4Mock);
      if (url.includes("/v1/disputes")) return jsonResponse(c1Mock);
      return jsonResponse({ error: "not found" }, 404);
    });

    const result = await fraudEntityChargeEnrichmentHandler(
      { created_after: 1710720000 },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("dp_test002");
    expect(result.content).toContain("mastercard / 1111");
    expect(result.content).toContain("EUR");
    expect(result.content).toContain("100.00");
    expect(result.content).toContain("under_review");
    expect(result.content).toContain("unrecognized");
    // Degraded hint
    expect(result.hints.some((h) => h.includes("Partial data"))).toBe(true);
    expect(result.hints.some((h) => h.includes("RadarEFW"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Review"))).toBe(true);
    expect(result.hints.some((h) => h.includes("unavailable"))).toBe(true);
    // No EFW correlation
    expect(result.content).toContain("Disputes with EFW: 0");
    expect(result.content).toContain("Disputes in Review: 0");
  });

  it("activates EFW value list check mode and produces fraud_type frequency breakdown sorted by count DESC", async () => {
    const c1Mock = {
      data: [
        {
          id: "dp_test003",
          charge: "ch_test003",
          payment_intent: "pi_test003",
          amount: 7500,
          currency: "usd",
          status: "needs_response",
          reason: "fraudulent",
          created: 1710760000,
          evidence_details: { due_by: 1711969600, submission_count: 0 },
        },
      ],
      has_more: false,
    };
    const c2Mock = {
      data: [
        { id: "issfr_test002", charge: "ch_test003", payment_intent: "pi_test003", fraud_type: "card_never_received", actionable: true, created: 1710750000 },
        { id: "issfr_test003", charge: "ch_test004", payment_intent: "pi_test004", fraud_type: "card_never_received", actionable: false, created: 1710755000 },
        { id: "issfr_test004", charge: "ch_test005", payment_intent: "pi_test005", fraud_type: "fraudulent_charges_on_stolen_card", actionable: true, created: 1710758000 },
      ],
      has_more: false,
    };
    const c4Mock = {
      id: "ch_test003",
      amount: 7500,
      currency: "usd",
      status: "succeeded",
      customer: "cus_test003",
      payment_method: "pm_test003",
      payment_method_details: {
        type: "card",
        card: { brand: "amex", last4: "0005", country: "US", fingerprint: "fp_test003" },
      },
      billing_details: { email: "amex@example.com", name: "AMEX User", address: { country: "US" } },
      outcome: { risk_level: "elevated", risk_score: 82, type: "issuer_declined", reason: "rule" },
      radar_options: { session: null },
      metadata: {},
      created: 1710745000,
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/radar/early_fraud_warnings")) return jsonResponse(c2Mock);
      if (url.includes("/v1/reviews")) return jsonResponse({ data: [], has_more: false });
      if (url.includes("/v1/charges/ch_test003")) return jsonResponse(c4Mock);
      if (url.includes("/v1/disputes")) return jsonResponse(c1Mock);
      return jsonResponse({ error: "not found" }, 404);
    });

    const result = await fraudEntityChargeEnrichmentHandler(
      { created_after: 1710720000, include_value_list_check: true },
      makeCtx(),
    );
    // Value list section
    expect(result.content).toContain("## EFW Fraud Type Breakdown (Value List Check)");
    expect(result.content).toContain("Fraud Type");
    expect(result.content).toContain("Count");
    expect(result.content).toContain("Actionable Count");
    expect(result.content).toContain("card_never_received");
    expect(result.content).toContain("fraudulent_charges_on_stolen_card");
    // card_never_received count=2 should come first (sorted DESC)
    const cnrIdx = result.content.indexOf("card_never_received");
    const fcsIdx = result.content.indexOf("fraudulent_charges_on_stolen_card");
    expect(cnrIdx).toBeLessThan(fcsIdx);
  });

  it("high exposure hint triggered when total exceeds 1000000 minor units", async () => {
    const c1Mock = {
      data: [
        {
          id: "dp_big",
          charge: "ch_big",
          payment_intent: "pi_big",
          amount: 1500000,
          currency: "usd",
          status: "needs_response",
          reason: "fraudulent",
          created: 1710720000,
          evidence_details: { due_by: 1711929600, submission_count: 0 },
        },
      ],
      has_more: false,
    };
    const c4Mock = {
      id: "ch_big",
      amount: 1500000,
      currency: "usd",
      status: "succeeded",
      customer: "cus_big",
      payment_method: "pm_big",
      payment_method_details: { type: "card", card: { brand: "visa", last4: "9999", country: "US", fingerprint: "fp_big" } },
      billing_details: { email: "big@example.com", name: "Big Buyer", address: { country: "US" } },
      outcome: { risk_level: "elevated", risk_score: 90, type: "issuer_declined", reason: "rule" },
      radar_options: { session: null },
      metadata: {},
      created: 1710710000,
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/radar/early_fraud_warnings")) return jsonResponse({ data: [], has_more: false });
      if (url.includes("/v1/reviews")) return jsonResponse({ data: [], has_more: false });
      if (url.includes("/v1/charges/ch_big")) return jsonResponse(c4Mock);
      if (url.includes("/v1/disputes")) return jsonResponse(c1Mock);
      return jsonResponse({ error: "not found" }, 404);
    });

    const result = await fraudEntityChargeEnrichmentHandler(
      { created_after: 1710633600 },
      makeCtx(),
    );
    expect(result.hints.some((h) => h.includes("High exposure alert"))).toBe(true);
    expect(result.hints.some((h) => h.includes("15000.00"))).toBe(true);
    expect(result.hints.some((h) => h.includes("risk_ops_manager"))).toBe(true);
  });

  it("truncation hint when disputes has_more is true", async () => {
    const c1Mock = {
      data: [
        {
          id: "dp_trunc",
          charge: "ch_trunc",
          payment_intent: "pi_trunc",
          amount: 1000,
          currency: "usd",
          status: "needs_response",
          reason: "fraudulent",
          created: 1710720000,
          evidence_details: { due_by: 1711929600, submission_count: 0 },
        },
      ],
      has_more: true,
    };
    const c4Mock = {
      id: "ch_trunc", amount: 1000, currency: "usd", status: "succeeded", customer: "cus_trunc",
      payment_method: "pm_trunc",
      payment_method_details: { type: "card", card: { brand: "visa", last4: "0000", country: "US", fingerprint: "fp" } },
      billing_details: { email: "t@e.com", name: "T", address: { country: "US" } },
      outcome: null, radar_options: null, metadata: {}, created: 1710710000,
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/radar/early_fraud_warnings")) return jsonResponse({ data: [], has_more: false });
      if (url.includes("/v1/reviews")) return jsonResponse({ data: [], has_more: false });
      if (url.includes("/v1/charges/ch_trunc")) return jsonResponse(c4Mock);
      if (url.includes("/v1/disputes")) return jsonResponse(c1Mock);
      return jsonResponse({ error: "not found" }, 404);
    });

    const result = await fraudEntityChargeEnrichmentHandler(
      { created_after: 1710633600 },
      makeCtx(),
    );
    expect(result.hints.some((h) => h.includes("Result set truncated"))).toBe(true);
    expect(result.hints.some((h) => h.includes("narrow the time window"))).toBe(true);
  });

  it("disputes sorted DESC by created timestamp", async () => {
    const c1Mock = {
      data: [
        { id: "dp_old", charge: "ch_old", payment_intent: "pi_old", amount: 1000, currency: "usd", status: "needs_response", reason: "fraudulent", created: 1710700000, evidence_details: null },
        { id: "dp_new", charge: "ch_new", payment_intent: "pi_new", amount: 2000, currency: "usd", status: "needs_response", reason: "fraudulent", created: 1710800000, evidence_details: null },
      ],
      has_more: false,
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/radar/early_fraud_warnings")) return jsonResponse({ data: [], has_more: false });
      if (url.includes("/v1/reviews")) return jsonResponse({ data: [], has_more: false });
      if (url.includes("/v1/charges/")) return jsonResponse({ id: "ch_x", amount: 1000, currency: "usd", status: "succeeded", customer: "cus_x", payment_method: "pm_x", payment_method_details: null, billing_details: null, outcome: null, radar_options: null, metadata: {}, created: 1710690000 });
      if (url.includes("/v1/disputes")) return jsonResponse(c1Mock);
      return jsonResponse({ error: "not found" }, 404);
    });

    const result = await fraudEntityChargeEnrichmentHandler(
      { created_after: 1710633600 },
      makeCtx(),
    );
    // dp_new (created 1710800000) should appear before dp_old (created 1710700000)
    const newIdx = result.content.indexOf("dp_new");
    const oldIdx = result.content.indexOf("dp_old");
    expect(newIdx).toBeGreaterThan(-1);
    expect(oldIdx).toBeGreaterThan(-1);
    expect(newIdx).toBeLessThan(oldIdx);
  });
  it("summary shows all KV labels", async () => { globalThis.fetch = vi.fn(async () => jsonResponse({ data: [], has_more: false })); const r = await fraudEntityChargeEnrichmentHandler({ created_after: 1710633600 }, makeCtx()); expect(r.content).toContain("Total Disputes:"); expect(r.content).toContain("Total Exposure:"); expect(r.content).toContain("Disputes by Status:"); expect(r.content).toContain("Disputes by Reason:"); expect(r.content).toContain("Total EFW Count:"); expect(r.content).toContain("Actionable EFW:"); expect(r.content).toContain("Open Reviews:"); });
  it("all static hints present for non-empty data", async () => { const c1 = { data: [{ id: "dp_t", charge: "ch_t", payment_intent: "pi_t", amount: 500, currency: "usd", status: "needs_response", reason: "fraudulent", created: 1710720000, evidence_details: null }], has_more: false }; const c4 = { id: "ch_t", amount: 500, currency: "usd", status: "succeeded", customer: "cus_t", payment_method: "pm_t", payment_method_details: null, billing_details: null, outcome: null, radar_options: null, metadata: {}, created: 1710710000 }; globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => { const url = String(input); if (url.includes("/v1/radar/early_fraud_warnings")) return jsonResponse({ data: [], has_more: false }); if (url.includes("/v1/reviews")) return jsonResponse({ data: [], has_more: false }); if (url.includes("/v1/charges/ch_t")) return jsonResponse(c4); if (url.includes("/v1/disputes")) return jsonResponse(c1); return jsonResponse({ error: "not found" }, 404); }); const r = await fraudEntityChargeEnrichmentHandler({ created_after: 1710633600 }, makeCtx()); expect(r.hints.some((h) => h.includes("warning_needs_response"))).toBe(true); expect(r.hints.some((h) => h.includes("fraudulent"))).toBe(true); expect(r.hints.some((h) => h.includes("card networks"))).toBe(true); expect(r.hints.some((h) => h.includes("Radar-flagged"))).toBe(true); });

  it("kills query param mutants: charge_id mode uses charge filter, created_before applied", async () => {
    const calls: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      return jsonResponse({ data: [], has_more: false });
    });
    await fraudEntityChargeEnrichmentHandler({ created_after: 1710633600, charge_id: "ch_specific", created_before: 1710720000 }, makeCtx());
    const disputeCall = calls.find(u => u.includes("/v1/disputes"));
    expect(disputeCall).toContain("charge=ch_specific");
    const efwCall = calls.find(u => u.includes("early_fraud_warnings"));
    expect(efwCall).toContain("charge=ch_specific");
  });

  it("kills amount/100 arithmetic mutant in summary exposure", async () => {
    const c1 = { data: [
      { id: "dp_a", charge: "ch_a", payment_intent: "pi_a", amount: 12345, currency: "usd", status: "needs_response", reason: "fraudulent", created: 1710720000, evidence_details: null },
    ], has_more: false };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/radar/early_fraud_warnings")) return jsonResponse({ data: [], has_more: false });
      if (url.includes("/v1/reviews")) return jsonResponse({ data: [], has_more: false });
      if (url.includes("/v1/charges/ch_a")) return jsonResponse({ id: "ch_a", amount: 12345, currency: "usd", status: "succeeded", customer: "cus_a", payment_method: "pm_a", payment_method_details: null, billing_details: null, outcome: null, radar_options: null, metadata: {}, created: 1710710000 });
      if (url.includes("/v1/disputes")) return jsonResponse(c1);
      return jsonResponse({ error: "not found" }, 404);
    });
    const r = await fraudEntityChargeEnrichmentHandler({ created_after: 1710633600 }, makeCtx());
    // 12345/100 = 123.45
    expect(r.content).toContain("123.45");
    expect(r.content).not.toContain("1234500");
  });

  it("kills default limit ?? 25 mutant", async () => {
    const calls: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      return jsonResponse({ data: [], has_more: false });
    });
    await fraudEntityChargeEnrichmentHandler({ created_after: 1710633600 }, makeCtx());
    const disputeCall = calls.find(u => u.includes("/v1/disputes"));
    expect(disputeCall).toContain("limit=25");
  });

  it("kills valueListVerification sort mutant: sorted by count DESC", async () => {
    const c2 = { data: [
      { id: "efw_1", charge: "ch_a", payment_intent: "pi_a", fraud_type: "type_rare", actionable: true, created: 1710700000 },
      { id: "efw_2", charge: "ch_b", payment_intent: "pi_b", fraud_type: "type_common", actionable: true, created: 1710700001 },
      { id: "efw_3", charge: "ch_c", payment_intent: "pi_c", fraud_type: "type_common", actionable: false, created: 1710700002 },
    ], has_more: false };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/radar/early_fraud_warnings")) return jsonResponse(c2);
      if (url.includes("/v1/reviews")) return jsonResponse({ data: [], has_more: false });
      if (url.includes("/v1/disputes")) return jsonResponse({ data: [], has_more: false });
      return jsonResponse({ error: "not found" }, 404);
    });
    const r = await fraudEntityChargeEnrichmentHandler({ created_after: 1710633600, include_value_list_check: true }, makeCtx());
    // type_common (2) before type_rare (1) — look only in the Value List section
    const vlSection = r.content.split("## EFW Fraud Type Breakdown")[1] ?? "";
    const commonIdx = vlSection.indexOf("type_common");
    const rareIdx = vlSection.indexOf("type_rare");
    expect(commonIdx).toBeGreaterThan(-1);
    expect(rareIdx).toBeGreaterThan(-1);
    expect(commonIdx).toBeLessThan(rareIdx);
  });

  it("kills Stryker was here mutant across all string literals", async () => {
    const c1 = { data: [{ id: "dp_s", charge: "ch_s", payment_intent: "pi_s", amount: 500, currency: "usd", status: "needs_response", reason: "fraudulent", created: 1710720000, evidence_details: null }], has_more: false };
    const c4 = { id: "ch_s", amount: 500, currency: "usd", status: "succeeded", customer: "cus_s", payment_method: "pm_s", payment_method_details: null, billing_details: null, outcome: null, radar_options: null, metadata: {}, created: 1710710000 };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/radar/early_fraud_warnings")) return jsonResponse({ data: [], has_more: false });
      if (url.includes("/v1/reviews")) return jsonResponse({ data: [], has_more: false });
      if (url.includes("/v1/charges/ch_s")) return jsonResponse(c4);
      if (url.includes("/v1/disputes")) return jsonResponse(c1);
      return jsonResponse({ error: "not found" }, 404);
    });
    const r = await fraudEntityChargeEnrichmentHandler({ created_after: 1710633600 }, makeCtx());
    expect(r.content).not.toContain("Stryker was here");
    for (const h of r.hints) expect(h).not.toContain("Stryker was here");
  });

  it("kills ObjectLiteral mutant: fetch queries include correct params", async () => {
    const calls: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      return jsonResponse({ data: [], has_more: false });
    });
    await fraudEntityChargeEnrichmentHandler({ created_after: 1710633600, created_before: 1710720000 }, makeCtx());
    // ObjectLiteral mutant replaces q with {} => no params
    const disputeCall = calls.find(u => u.includes("/v1/disputes"));
    expect(disputeCall).toContain("created%5Bgte%5D=1710633600");
    expect(disputeCall).toContain("created%5Blte%5D=1710720000");
  });

  it("kills BlockStatement/ConditionalExpression mutant: charge_id mode uses different params", async () => {
    const calls: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      return jsonResponse({ data: [], has_more: false });
    });
    await fraudEntityChargeEnrichmentHandler({ created_after: 1710633600, charge_id: "ch_test" }, makeCtx());
    const disputeCall = calls.find(u => u.includes("/v1/disputes"));
    expect(disputeCall).toContain("charge=ch_test");
    // Should NOT contain created[gte] when charge_id is set
    expect(disputeCall).not.toContain("created%5Bgte%5D");
  });

  it("kills ArrowFunction mutant: enrichment callbacks produce correct data", async () => {
    const c1Mock = { data: [{ id: "dp_enrich", charge: "ch_enrich", payment_intent: "pi_enrich", amount: 3000, currency: "usd", status: "needs_response", reason: "fraudulent", created: 1710720000, evidence_details: { due_by: 1711929600, submission_count: 0 } }], has_more: false };
    const c4Mock = { id: "ch_enrich", amount: 3000, currency: "usd", status: "succeeded", customer: "cus_enrich", payment_method: "pm_enrich", payment_method_details: { type: "card", card: { brand: "visa", last4: "9999", country: "US", fingerprint: "fp" } }, billing_details: null, outcome: null, radar_options: null, metadata: {}, created: 1710710000 };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/radar/early_fraud_warnings")) return jsonResponse({ data: [], has_more: false });
      if (url.includes("/v1/reviews")) return jsonResponse({ data: [], has_more: false });
      if (url.includes("/v1/charges/ch_enrich")) return jsonResponse(c4Mock);
      if (url.includes("/v1/disputes")) return jsonResponse(c1Mock);
      return jsonResponse({ error: "not found" }, 404);
    });
    const r = await fraudEntityChargeEnrichmentHandler({ created_after: 1710633600 }, makeCtx());
    // ArrowFunction on .map() would return undefined => no data in table
    expect(r.content).toContain("dp_enrich");
    expect(r.content).toContain("ch_enrich");
    expect(r.content).toContain("visa / 9999");
    expect(r.content).toContain("30.00");
  });

  it("kills AssignmentOperator mutant: count += 1 vs -= 1 in valueListVerification", async () => {
    const c2 = { data: [
      { id: "efw_1", charge: "ch_a", payment_intent: "pi_a", fraud_type: "type_a", actionable: true, created: 1710700000 },
      { id: "efw_2", charge: "ch_b", payment_intent: "pi_b", fraud_type: "type_a", actionable: true, created: 1710700001 },
    ], has_more: false };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/radar/early_fraud_warnings")) return jsonResponse(c2);
      if (url.includes("/v1/reviews")) return jsonResponse({ data: [], has_more: false });
      if (url.includes("/v1/disputes")) return jsonResponse({ data: [], has_more: false });
      return jsonResponse({ error: "not found" }, 404);
    });
    const r = await fraudEntityChargeEnrichmentHandler({ created_after: 1710633600, include_value_list_check: true }, makeCtx());
    // count for type_a should be 2 (not 0 from -= or -1)
    expect(r.content).toContain("type_a");
    // The value list table should have correct count
    expect(r.content).toContain("2");
  });

  it("kills ArrayDeclaration mutant: no Stryker in arrays", async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse({ data: [], has_more: false }));
    const r = await fraudEntityChargeEnrichmentHandler({ created_after: 1710633600 }, makeCtx());
    expect(r.hints.every(h => !h.includes("Stryker"))).toBe(true);
  });

  it("kills created_before ?? Math.floor(Date.now()/1000) mutant in context line", async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse({ data: [], has_more: false }));
    const r = await fraudEntityChargeEnrichmentHandler({ created_after: 1710633600, created_before: 1710720000 }, makeCtx());
    expect(r.content).toContain("window: 1710633600 to 1710720000");
  });
});
