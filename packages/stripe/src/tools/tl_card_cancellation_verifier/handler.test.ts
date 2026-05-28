import { describe, it, expect, vi, afterEach } from "vitest";
import { cardCancellationVerifierHandler } from "./handler.js";
import { StripeClient } from "../../stripe/client.js";
import type { ToolContext } from "../../server.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function makeCtx(): ToolContext {
  return { stripe: new StripeClient({ apiToken: "sk_test_token_for_unit_tests_only_1234567890" }) };
}

function mockMultiUrl(responses: {
  c1: unknown;
  c2: unknown;
  c3: unknown;
  c4: unknown;
  c2Status?: number;
  c3Status?: number;
  c4Status?: number;
}) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/issuing/authorizations") && url.includes("status=pending")) {
      return new Response(
        responses.c3Status === 500 ? "Server Error" : JSON.stringify(responses.c3),
        {
          status: responses.c3Status ?? 200,
          headers: { "Content-Type": "application/json" },
        },
      );
    }
    if (url.includes("/issuing/authorizations")) {
      return new Response(
        responses.c4Status === 500 ? "Server Error" : JSON.stringify(responses.c4),
        {
          status: responses.c4Status ?? 200,
          headers: { "Content-Type": "application/json" },
        },
      );
    }
    if (/\/issuing\/cards\/[^?/]+/.test(url)) {
      return new Response(
        responses.c2Status === 404
          ? JSON.stringify({ error: { type: "invalid_request_error", code: "resource_missing", message: "No such card" } })
          : JSON.stringify(responses.c2),
        {
          status: responses.c2Status ?? 200,
          headers: { "Content-Type": "application/json" },
        },
      );
    }
    if (url.includes("/issuing/cards")) {
      return new Response(JSON.stringify(responses.c1), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response("Not Found", { status: 404 });
  });
}

// ─── Fixtures ────────────────────────────────────────────────────

const c1_single_canceled = {
  data: [
    {
      id: "ic_1234",
      last4: "4242",
      status: "canceled",
      type: "virtual",
      cardholder: "ich_1234",
      exp_month: 12,
      exp_year: 2026,
      created: 1700000000,
      cancellation_reason: "lost",
      spending_controls: { spending_limits: [] },
    },
  ],
  has_more: false,
};

const c2_canceled = {
  id: "ic_1234",
  last4: "4242",
  status: "canceled",
  type: "virtual",
  brand: "Visa",
  currency: "usd",
  cardholder: "ich_1234",
  exp_month: 12,
  exp_year: 2026,
  created: 1700000000,
  cancellation_reason: "lost",
  spending_controls: { spending_limits: [], allowed_categories: [], blocked_categories: [] },
  metadata: {},
};

const c3_empty = { data: [], has_more: false };

const c4_three_closed = {
  data: [
    { id: "iauth_001", status: "closed", amount: 5000, currency: "usd", card: "ic_1234", created: 1699990000, merchant_data: { name: "Office Depot", category: "5111", city: "Austin", country: "US" }, approved: true },
    { id: "iauth_002", status: "closed", amount: 2500, currency: "usd", card: "ic_1234", created: 1699980000, merchant_data: { name: "Starbucks", category: "5814", city: "Austin", country: "US" }, approved: true },
    { id: "iauth_003", status: "closed", amount: 8000, currency: "usd", card: "ic_1234", created: 1699970000, merchant_data: { name: "Delta Airlines", category: "4511", city: "Dallas", country: "US" }, approved: true },
  ],
  has_more: false,
};

// ─── Tests ───────────────────────────────────────────────────────

describe("cardCancellationVerifierHandler", () => {
  it("happy path — canceled card with zero pending authorizations", async () => {
    globalThis.fetch = mockMultiUrl({
      c1: c1_single_canceled,
      c2: c2_canceled,
      c3: c3_empty,
      c4: c4_three_closed,
    });
    const result = await cardCancellationVerifierHandler(
      { cardholder_id: "ich_1234", card_id: "ic_1234" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("CLEARED");
    expect(result.content).toContain("ic_1234");
    expect(result.content).toContain("4242");
    expect(result.content).toContain("Compliance Summary");
    expect(result.content).toContain("All Cardholder Cards");
    expect(result.content).toContain("Office Depot");
    expect(Array.isArray(result.hints)).toBe(true);
    // Section headers
    expect(result.content).toContain("## Card Status");
    expect(result.content).toContain("## Compliance Summary");
    expect(result.content).toContain("## Pending Authorizations");
    expect(result.content).toContain("## Recent Authorization History");
    expect(result.content).toContain("## All Cardholder Cards");
    // Card Status KV labels
    expect(result.content).toContain("Card ID: ic_1234");
    expect(result.content).toContain("Last4: 4242");
    expect(result.content).toContain("Status: canceled");
    expect(result.content).toContain("Type: virtual");
    expect(result.content).toContain("Brand: Visa");
    expect(result.content).toContain("Currency: usd");
    expect(result.content).toContain("Cardholder: ich_1234");
    expect(result.content).toContain("Expiry: 12/2026");
    expect(result.content).toContain("Cancellation Reason: lost");
    // Compliance Summary KV labels
    expect(result.content).toContain("Compliance Status: CLEARED");
    expect(result.content).toContain("Pending Count: 0");
    expect(result.content).toContain("Pending Total (cents): 0");
    expect(result.content).toContain("Cardholder Total Cards: 1");
    expect(result.content).toContain("Card Confirmed Canceled: true");
    // Pending Authorizations empty
    expect(result.content).toContain("(none)");
    // Recent Auth History CSV headers
    expect(result.content).toContain("Merchant");
    expect(result.content).toContain("Category");
    expect(result.content).toContain("Approved");
    // All Cardholder Cards CSV headers
    expect(result.content).toContain("Card ID");
    expect(result.content).toContain("Last4");
    // Context line
    expect(result.content).toContain("Card ic_1234 (last4: 4242)");
    expect(result.content).toContain("Compliance: CLEARED");
    expect(result.content).toContain("0 pending authorization(s)");
    expect(result.content).toContain("1 card(s) on cardholder");
    // Static hints content
    expect(result.hints.some((h) => h.includes("Authorization status values"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Card status values"))).toBe(true);
    expect(result.hints.some((h) => h.includes("smallest currency unit"))).toBe(true);
    expect(result.hints.some((h) => h.includes("canceled card may still have pending"))).toBe(true);
    // Conditional: CLEARED fires compliance sign-off hint
    expect(result.hints.some((h) => h.includes("cleared for compliance sign-off"))).toBe(true);
    // Conditional: no pending, so no pending risk hint
    expect(result.hints.some((h) => h.includes("pending authorization(s) totaling"))).toBe(false);
    // Conditional: card is canceled, so no "not been confirmed" hint
    expect(result.hints.some((h) => h.includes("cancellation has not been confirmed"))).toBe(false);
    // Conditional: only 1 card, so no multi-card hint
    expect(result.hints.some((h) => h.includes("cards found for this cardholder"))).toBe(false);
  });

  it("pending risk — canceled card with active pending authorizations", async () => {
    const c1_5678 = {
      data: [
        {
          id: "ic_5678",
          last4: "1111",
          status: "canceled",
          type: "physical",
          cardholder: "ich_5678",
          exp_month: 6,
          exp_year: 2025,
          created: 1698000000,
          cancellation_reason: "design_rejected",
          spending_controls: { spending_limits: [] },
        },
      ],
      has_more: false,
    };
    const c2_5678 = {
      id: "ic_5678",
      last4: "1111",
      status: "canceled",
      type: "physical",
      brand: "Mastercard",
      currency: "usd",
      cardholder: "ich_5678",
      exp_month: 6,
      exp_year: 2025,
      created: 1698000000,
      cancellation_reason: "design_rejected",
      spending_controls: { spending_limits: [], allowed_categories: [], blocked_categories: [] },
      metadata: {},
    };
    const c3_two_pending = {
      data: [
        { id: "iauth_101", status: "pending", amount: 10000, currency: "usd", card: "ic_5678", created: 1700100000, merchant_data: { name: "Amazon", category: "5999", city: "Seattle", country: "US" }, approved: true },
        { id: "iauth_102", status: "pending", amount: 5000, currency: "usd", card: "ic_5678", created: 1700090000, merchant_data: { name: "Uber", category: "4121", city: "Austin", country: "US" }, approved: true },
      ],
      has_more: false,
    };
    globalThis.fetch = mockMultiUrl({
      c1: c1_5678,
      c2: c2_5678,
      c3: c3_two_pending,
      c4: c3_two_pending,
    });
    const result = await cardCancellationVerifierHandler(
      { cardholder_id: "ich_5678", card_id: "ic_5678" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("PENDING_RISK");
    expect(result.content).toContain("Amazon");
    expect(result.content).toContain("Uber");
    expect(result.content).toContain("## Pending Authorizations");
    // Pending Auth CSV headers
    expect(result.content).toContain("Auth ID");
    expect(result.content).toContain("Amount");
    expect(result.content).toContain("Currency");
    expect(result.content).toContain("Merchant");
    expect(result.content).toContain("Category");
    expect(result.content).toContain("City");
    expect(result.content).toContain("Country");
    expect(result.content).toContain("Created");
    // Compliance Summary values
    expect(result.content).toContain("Pending Count: 2");
    expect(result.content).toContain("Pending Total (cents): 15000");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("2 pending authorization(s) totaling 15000 cents"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Manual clearance"))).toBe(true);
    expect(result.hints.some((h) => h.includes("cleared for compliance sign-off"))).toBe(false);
  });

  it("card not found — invalid card_id returns 404 on c2", async () => {
    globalThis.fetch = mockMultiUrl({
      c1: { data: [], has_more: false },
      c2: {},
      c2Status: 404,
      c3: c3_empty,
      c4: c4_three_closed,
    });
    await expect(
      cardCancellationVerifierHandler(
        { cardholder_id: "ich_1234", card_id: "ic_notexist" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("enrichment degraded — c4 returns 500, output still produced from c1/c2/c3", async () => {
    const c1_9999 = {
      data: [
        {
          id: "ic_9999",
          last4: "7777",
          status: "canceled",
          type: "virtual",
          cardholder: "ich_9999",
          exp_month: 3,
          exp_year: 2027,
          created: 1700200000,
          cancellation_reason: null,
          spending_controls: { spending_limits: [] },
        },
      ],
      has_more: false,
    };
    const c2_9999 = {
      id: "ic_9999",
      last4: "7777",
      status: "canceled",
      type: "virtual",
      brand: "Visa",
      currency: "usd",
      cardholder: "ich_9999",
      exp_month: 3,
      exp_year: 2027,
      created: 1700200000,
      cancellation_reason: null,
      spending_controls: { spending_limits: [], allowed_categories: [], blocked_categories: [] },
      metadata: {},
    };
    const c3_one_pending = {
      data: [
        { id: "iauth_201", status: "pending", amount: 7500, currency: "usd", card: "ic_9999", created: 1700250000, merchant_data: { name: "Marriott", category: "7011", city: "Chicago", country: "US" }, approved: true },
      ],
      has_more: false,
    };
    globalThis.fetch = mockMultiUrl({
      c1: c1_9999,
      c2: c2_9999,
      c3: c3_one_pending,
      c4: {},
      c4Status: 500,
    });
    const result = await cardCancellationVerifierHandler(
      { cardholder_id: "ich_9999", card_id: "ic_9999" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("PENDING_RISK");
    expect(result.content).toContain("Marriott");
    expect(result.content).toContain("Recent Authorization History");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("unavailable"))).toBe(true);
  });

  it("card not canceled — active card status triggers NOT_CANCELED compliance", async () => {
    const c1_active = {
      data: [
        {
          id: "ic_3333",
          last4: "9999",
          status: "active",
          type: "virtual",
          cardholder: "ich_3333",
          exp_month: 9,
          exp_year: 2026,
          created: 1695000000,
          cancellation_reason: null,
          spending_controls: { spending_limits: [] },
        },
      ],
      has_more: false,
    };
    const c2_active = {
      id: "ic_3333",
      last4: "9999",
      status: "active",
      type: "virtual",
      brand: "Visa",
      currency: "usd",
      cardholder: "ich_3333",
      exp_month: 9,
      exp_year: 2026,
      created: 1695000000,
      cancellation_reason: null,
      spending_controls: { spending_limits: [], allowed_categories: [], blocked_categories: [] },
      metadata: {},
    };
    globalThis.fetch = mockMultiUrl({
      c1: c1_active,
      c2: c2_active,
      c3: c3_empty,
      c4: { data: [], has_more: false },
    });
    const result = await cardCancellationVerifierHandler(
      { cardholder_id: "ich_3333", card_id: "ic_3333" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("NOT_CANCELED");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("Card status is 'active'"))).toBe(true);
    expect(result.hints.some((h) => h.includes("cleared for compliance sign-off"))).toBe(false);
  });

  it("multiple cards on cardholder — multi-card warning fires", async () => {
    const c1_multi = {
      data: [
        { id: "ic_A", last4: "1111", status: "canceled", type: "virtual", cardholder: "ich_multi", exp_month: 1, exp_year: 2025, created: 1680000000, cancellation_reason: "lost", spending_controls: { spending_limits: [] } },
        { id: "ic_B", last4: "2222", status: "active", type: "virtual", cardholder: "ich_multi", exp_month: 12, exp_year: 2026, created: 1690000000, cancellation_reason: null, spending_controls: { spending_limits: [] } },
        { id: "ic_C", last4: "3333", status: "active", type: "physical", cardholder: "ich_multi", exp_month: 6, exp_year: 2027, created: 1695000000, cancellation_reason: null, spending_controls: { spending_limits: [] } },
      ],
      has_more: false,
    };
    const c2_icA = {
      id: "ic_A",
      last4: "1111",
      status: "canceled",
      type: "virtual",
      brand: "Visa",
      currency: "usd",
      cardholder: "ich_multi",
      exp_month: 1,
      exp_year: 2025,
      created: 1680000000,
      cancellation_reason: "lost",
      spending_controls: { spending_limits: [], allowed_categories: [], blocked_categories: [] },
      metadata: {},
    };
    globalThis.fetch = mockMultiUrl({
      c1: c1_multi,
      c2: c2_icA,
      c3: c3_empty,
      c4: { data: [], has_more: false },
    });
    const result = await cardCancellationVerifierHandler(
      { cardholder_id: "ich_multi", card_id: "ic_A" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("CLEARED");
    expect(result.content).toContain("ic_A");
    expect(result.content).toContain("ic_B");
    expect(result.content).toContain("ic_C");
    expect(result.content).toContain("All Cardholder Cards");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("3 cards found for this cardholder"))).toBe(true);
    expect(result.hints.some((h) => h.includes("audit all cards for the terminated employee"))).toBe(true);
  });

  it("cancellation reason shown correctly in context line and card detail", async () => {
    globalThis.fetch = mockMultiUrl({ c1: c1_single_canceled, c2: c2_canceled, c3: c3_empty, c4: c4_three_closed });
    const result = await cardCancellationVerifierHandler({ cardholder_id: "ich_1234", card_id: "ic_1234" }, makeCtx());
    expect(result.content).toContain("Status: canceled");
    expect(result.content).toContain("Cancellation Reason: lost");
    expect(result.content).toContain("Card Confirmed Canceled: true");
  });

  it("recent auth history CSV has all 7 columns", async () => {
    globalThis.fetch = mockMultiUrl({ c1: c1_single_canceled, c2: c2_canceled, c3: c3_empty, c4: c4_three_closed });
    const result = await cardCancellationVerifierHandler({ cardholder_id: "ich_1234", card_id: "ic_1234" }, makeCtx());
    expect(result.content).toContain("Created");
    expect(result.content).toContain("Amount");
    expect(result.content).toContain("Currency");
    expect(result.content).toContain("Merchant");
    expect(result.content).toContain("Category");
    expect(result.content).toContain("Status");
    expect(result.content).toContain("Approved");
  });

  it("all cardholder cards table includes Cancellation Reason column", async () => {
    globalThis.fetch = mockMultiUrl({ c1: c1_single_canceled, c2: c2_canceled, c3: c3_empty, c4: c4_three_closed });
    const result = await cardCancellationVerifierHandler({ cardholder_id: "ich_1234", card_id: "ic_1234" }, makeCtx());
    expect(result.content).toContain("Cancellation Reason");
    expect(result.content).toContain("Card ID");
    expect(result.content).toContain("Last4");
    expect(result.content).toContain("Type");
  });

  it("validates both cardholder_id and card_id required", async () => {
    await expect(cardCancellationVerifierHandler({ card_id: "ic_1234" }, makeCtx())).rejects.toThrow();
    await expect(cardCancellationVerifierHandler({ cardholder_id: "ich_1234" }, makeCtx())).rejects.toThrow();
  });

  it("kills all surviving mutants: string literals, conditionals, sort, arithmetic", async () => {
    globalThis.fetch = mockMultiUrl({ c1: c1_single_canceled, c2: c2_canceled, c3: c3_empty, c4: c4_three_closed });
    const r = await cardCancellationVerifierHandler({ cardholder_id: "ich_1234", card_id: "ic_1234" }, makeCtx());
    // All string literal kills
    expect(r.content).not.toContain("Stryker was here");
    // Card Status KV
    expect(r.content).toContain("Card ID:");
    expect(r.content).toContain("Last4:");
    expect(r.content).toContain("Status:");
    expect(r.content).toContain("Type:");
    expect(r.content).toContain("Brand:");
    expect(r.content).toContain("Currency:");
    expect(r.content).toContain("Cardholder:");
    expect(r.content).toContain("Expiry:");
    expect(r.content).toContain("Cancellation Reason:");
    // Compliance Summary KV
    expect(r.content).toContain("Compliance Status:");
    expect(r.content).toContain("Pending Count:");
    expect(r.content).toContain("Pending Total (cents):");
    expect(r.content).toContain("Cardholder Total Cards:");
    expect(r.content).toContain("Card Confirmed Canceled:");
    // Section headers
    expect(r.content).toContain("## Card Status");
    expect(r.content).toContain("## Compliance Summary");
    expect(r.content).toContain("## Pending Authorizations");
    expect(r.content).toContain("## Recent Authorization History");
    expect(r.content).toContain("## All Cardholder Cards");
    // Context line
    expect(r.content).toContain("Card ic_1234 (last4: 4242)");
    expect(r.content).toContain("Status: canceled");
    expect(r.content).toContain("Compliance: CLEARED");
    expect(r.content).toContain("0 pending authorization(s)");
    expect(r.content).toContain("1 card(s) on cardholder");
    // Pending auths empty (no CSV headers when empty — just "(none)")
    // Recent auth CSV headers (present because c4 has data)
    expect(r.content).toContain("Amount");
    expect(r.content).toContain("Currency");
    expect(r.content).toContain("Merchant");
    expect(r.content).toContain("Category");
    expect(r.content).toContain("Created");
    expect(r.content).toContain("Approved");
    // All cards CSV headers
    expect(r.content).toContain("Cancellation Reason");
    // Recent auth data
    expect(r.content).toContain("Office Depot");
    expect(r.content).toContain("Starbucks");
    expect(r.content).toContain("Delta Airlines");
    // Pending empty
    expect(r.content).toContain("(none)");
    // Static hints full text
    expect(r.hints.some((h: string) => h.includes("Authorization status values: pending (not yet captured"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("closed (settled and complete)"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("reversed (voided by issuer or merchant)"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Card status values: active (usable for purchases)"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("inactive (temporarily blocked)"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("canceled (permanently terminated"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Amounts are in the smallest currency unit (cents for USD)"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("A canceled card may still have pending authorizations"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("contact the card network immediately"))).toBe(true);
    // CLEARED hint
    expect(r.hints.some((h: string) => h.includes("Card is in canceled status with zero pending authorizations — cleared for compliance sign-off"))).toBe(true);
    // Sort: recent auths sorted by created DESC
    const odIdx = r.content.indexOf("Office Depot");
    const sbIdx = r.content.indexOf("Starbucks");
    const daIdx = r.content.indexOf("Delta Airlines");
    expect(odIdx).toBeLessThan(sbIdx);
    expect(sbIdx).toBeLessThan(daIdx);
  });

  it("recent_auth_limit param is respected", async () => {
    let capturedUrl = "";
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/issuing/authorizations") && !url.includes("status=pending") && !capturedUrl) capturedUrl = url;
      if (url.includes("/issuing/authorizations")) return new Response(JSON.stringify(c3_empty), { status: 200, headers: { "Content-Type": "application/json" } });
      if (/\/issuing\/cards\/[^?/]+/.test(url)) return new Response(JSON.stringify(c2_canceled), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/issuing/cards")) return new Response(JSON.stringify(c1_single_canceled), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });
    await cardCancellationVerifierHandler({ cardholder_id: "ich_1234", card_id: "ic_1234", recent_auth_limit: 5 }, makeCtx());
    expect(capturedUrl).toContain("limit=5");
  });

  it("cancellation_reason null shows 'not recorded'", async () => {
    const c1_null_reason = { data: [{ ...c1_single_canceled.data[0], cancellation_reason: null }], has_more: false };
    const c2_null_reason = { ...c2_canceled, cancellation_reason: null };
    globalThis.fetch = mockMultiUrl({ c1: c1_null_reason, c2: c2_null_reason, c3: c3_empty, c4: c4_three_closed });
    const r = await cardCancellationVerifierHandler({ cardholder_id: "ich_1234", card_id: "ic_1234" }, makeCtx());
    expect(r.content).toContain("Cancellation Reason: not recorded");
  });

  it("kills ArithmeticOperator mutants: pending auth total and cardholder total", async () => {
    // 2 pending auths totaling 15000 cents
    const c3_pending = {
      data: [
        { id: "iauth_p1", status: "pending", amount: 10000, currency: "usd", card: "ic_1234", created: 1700100000, merchant_data: { name: "Amazon", category: "5999", city: "Seattle", country: "US" }, approved: true },
        { id: "iauth_p2", status: "pending", amount: 5000, currency: "usd", card: "ic_1234", created: 1700090000, merchant_data: { name: "Uber", category: "4121", city: "Austin", country: "US" }, approved: true },
      ],
      has_more: false,
    };
    globalThis.fetch = mockMultiUrl({ c1: c1_single_canceled, c2: c2_canceled, c3: c3_pending, c4: c4_three_closed });
    const r = await cardCancellationVerifierHandler({ cardholder_id: "ich_1234", card_id: "ic_1234" }, makeCtx());
    // Summary: pending_count=2, pending_total=15000
    expect(r.content).toContain("Pending Count: 2");
    expect(r.content).toContain("Pending Total (cents): 15000");
    expect(r.content).toContain("PENDING_RISK");
    expect(r.content).toContain("2 pending authorization(s)");
    // Pending auths CSV with data — Auth ID header should appear
    expect(r.content).toContain("Auth ID");
    expect(r.content).toContain("iauth_p1");
    expect(r.content).toContain("iauth_p2");
    expect(r.content).toContain("Amazon");
    expect(r.content).toContain("Uber");
    // Pending risk hint fires
    expect(r.hints.some((h: string) => h.includes("2 pending authorization(s) totaling 15000 cents"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Manual clearance or card network block required"))).toBe(true);
    // CLEARED hint should NOT fire
    expect(r.hints.some((h: string) => h.includes("cleared for compliance sign-off"))).toBe(false);
    expect(r.content).not.toContain("Stryker was here");
  });

  it("kills MethodExpression mutants: sort order of cardholder cards and recent auths", async () => {
    // Multiple cardholder cards with different created dates
    const c1_multi = {
      data: [
        { id: "ic_old", last4: "1111", status: "canceled", type: "virtual", cardholder: "ich_1234", exp_month: 1, exp_year: 2025, created: 1680000000, cancellation_reason: "lost", spending_controls: { spending_limits: [] } },
        { id: "ic_new", last4: "2222", status: "active", type: "physical", cardholder: "ich_1234", exp_month: 12, exp_year: 2026, created: 1700000000, cancellation_reason: null, spending_controls: { spending_limits: [] } },
      ],
      has_more: false,
    };
    globalThis.fetch = mockMultiUrl({ c1: c1_multi, c2: c2_canceled, c3: c3_empty, c4: c4_three_closed });
    const r = await cardCancellationVerifierHandler({ cardholder_id: "ich_1234", card_id: "ic_1234" }, makeCtx());
    // Cards sorted by created DESC: ic_new (1700000000) before ic_old (1680000000)
    const newIdx = r.content.indexOf("ic_new");
    const oldIdx = r.content.indexOf("ic_old");
    expect(newIdx).toBeLessThan(oldIdx);
    // Multi-card hint fires
    expect(r.hints.some((h: string) => h.includes("2 cards found for this cardholder"))).toBe(true);
    expect(r.content).toContain("Cardholder Total Cards: 2");
    expect(r.content).not.toContain("Stryker was here");
  });
});
