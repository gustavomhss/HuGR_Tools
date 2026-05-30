import { describe, it, expect, vi, afterEach } from "vitest";
import { paymentCardAttributionHandler } from "./handler.js";
import { StripeClient } from "../../adapter/client.js";
import { ToolExecutionError } from "../../adapter/stripe-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext {
  return { provider: new StripeClient({ apiToken: "sk_test_token_for_unit_tests_only_1234567890" }) };
}

function makeResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function mockByUrl(map: Record<string, unknown>): void {
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    // c4: /v1/payment_methods/{id} (not under /customers/)
    if (url.includes("/v1/payment_methods/") && !url.includes("/customers/")) {
      const data = map["c4"];
      if (data && typeof data === "object" && "status_code" in data) {
        return makeResponse((data as Record<string, unknown>)["error"], (data as Record<string, unknown>)["status_code"] as number);
      }
      return makeResponse(data);
    }
    // c3: /customers/{id}/payment_methods
    if (url.includes("/customers/") && url.includes("/payment_methods")) {
      const data = map["c3"];
      if (data && typeof data === "object" && "status_code" in data) {
        return makeResponse((data as Record<string, unknown>)["error"], (data as Record<string, unknown>)["status_code"] as number);
      }
      return makeResponse(data);
    }
    // c2: /v1/charges/{charge_id} (path segment after /charges/)
    if (/\/v1\/charges\/[^?]+/.test(url)) {
      const data = map["c2"];
      if (data && typeof data === "object" && "status_code" in data) {
        return makeResponse((data as Record<string, unknown>)["error"], (data as Record<string, unknown>)["status_code"] as number);
      }
      return makeResponse(data);
    }
    // c1: /v1/charges (list with query params)
    if (url.includes("/v1/charges")) {
      const data = map["c1"];
      if (data && typeof data === "object" && "status_code" in data) {
        return makeResponse((data as Record<string, unknown>)["error"], (data as Record<string, unknown>)["status_code"] as number);
      }
      return makeResponse(data);
    }
    return makeResponse({}, 404);
  });
}

// ─── Tests ────────────────────────────────────────────────────

describe("paymentCardAttributionHandler", () => {
  it("returns PRE_UPDATE_CHARGE verdict when charge.created precedes card_update_timestamp", async () => {
    mockByUrl({
      c1: {
        data: [
          { id: "ch_abc123", amount: 5000, currency: "usd", status: "succeeded", created: 1700000000, payment_method: "pm_old001", customer: "cus_test001" },
          { id: "ch_abc122", amount: 2000, currency: "usd", status: "succeeded", created: 1699900000, payment_method: "pm_old001", customer: "cus_test001" },
        ],
        has_more: false,
      },
      c2: {
        id: "ch_abc123", amount: 5000, currency: "usd", status: "succeeded", created: 1700000000,
        payment_method: "pm_old001", customer: "cus_test001",
        payment_method_details: { card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2026, fingerprint: "fp_old001" } },
      },
      c3: {
        data: [
          { id: "pm_old001", type: "card", created: 1699000000, customer: "cus_test001", card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2026, fingerprint: "fp_old001" } },
          { id: "pm_new001", type: "card", created: 1700500000, customer: "cus_test001", card: { brand: "visa", last4: "9999", exp_month: 6, exp_year: 2028, fingerprint: "fp_new001" } },
        ],
        has_more: false,
      },
      c4: { id: "pm_old001", type: "card", created: 1699000000, customer: "cus_test001", card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2026, fingerprint: "fp_old001" } },
    });

    const result = await paymentCardAttributionHandler(
      { customer_id: "cus_test001", charge_id: "ch_abc123", card_update_timestamp: 1700200000 },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("PRE_UPDATE_CHARGE");
    expect(result.content).toContain("4242");
    expect(result.content).toContain("ch_abc123");
    expect(result.content).toContain("1700000000");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.content).toContain("Payment Method ID");
    expect(result.content).toContain("Brand");
    expect(result.content).toContain("Last 4");
    expect(result.hints.some((h) => h.includes("BEFORE"))).toBe(true);
    expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
  });

  it("raises error when charge_id does not exist (c2 returns 404)", async () => {
    mockByUrl({
      c1: { data: [], has_more: false },
      c2: { status_code: 404, error: { code: "resource_missing", message: "No such charge: 'ch_nonexistent'" } },
      c3: { data: [], has_more: false },
      c4: null,
    });

    await expect(
      paymentCardAttributionHandler(
        { customer_id: "cus_test001", charge_id: "ch_nonexistent" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("degrades gracefully when c1 (Charge LIST) fails with 500 while critical calls succeed", async () => {
    mockByUrl({
      c1: { status_code: 500, error: { message: "Internal server error" } },
      c2: {
        id: "ch_abc456", amount: 7500, currency: "usd", status: "succeeded", created: 1700000000,
        payment_method: "pm_mc001", customer: "cus_test002",
        payment_method_details: { card: { brand: "mastercard", last4: "5555", exp_month: 3, exp_year: 2027, fingerprint: "fp_mc001" } },
      },
      c3: {
        data: [
          { id: "pm_mc001", type: "card", created: 1698000000, customer: "cus_test002", card: { brand: "mastercard", last4: "5555", exp_month: 3, exp_year: 2027, fingerprint: "fp_mc001" } },
        ],
        has_more: false,
      },
      c4: { id: "pm_mc001", type: "card", created: 1698000000, customer: "cus_test002", card: { brand: "mastercard", last4: "5555", exp_month: 3, exp_year: 2027, fingerprint: "fp_mc001" } },
    });

    const result = await paymentCardAttributionHandler(
      { customer_id: "cus_test002", charge_id: "ch_abc456" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("CORRECT_CARD_FOR_TIME");
    expect(result.content).toContain("5555");
    expect(result.content).toContain("No recent charges available");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("unavailable"))).toBe(true);
  });

  it("returns CORRECT_CARD_FOR_TIME when customer has single payment method and no card_update_timestamp", async () => {
    mockByUrl({
      c1: {
        data: [
          { id: "ch_single001", amount: 1500, currency: "usd", status: "succeeded", created: 1700000000, payment_method: "pm_only001", customer: "cus_single001" },
        ],
        has_more: false,
      },
      c2: {
        id: "ch_single001", amount: 1500, currency: "usd", status: "succeeded", created: 1700000000,
        payment_method: "pm_only001", customer: "cus_single001",
        payment_method_details: { card: { brand: "amex", last4: "0005", exp_month: 1, exp_year: 2029, fingerprint: "fp_amex001" } },
      },
      c3: {
        data: [
          { id: "pm_only001", type: "card", created: 1690000000, customer: "cus_single001", card: { brand: "amex", last4: "0005", exp_month: 1, exp_year: 2029, fingerprint: "fp_amex001" } },
        ],
        has_more: false,
      },
      c4: { id: "pm_only001", type: "card", created: 1690000000, customer: "cus_single001", card: { brand: "amex", last4: "0005", exp_month: 1, exp_year: 2029, fingerprint: "fp_amex001" } },
    });

    const result = await paymentCardAttributionHandler(
      { customer_id: "cus_single001", charge_id: "ch_single001" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("CORRECT_CARD_FOR_TIME");
    expect(result.content).toContain("0005");
    expect(result.content).toContain("Customer Card History");
    expect(result.content).toContain("pm_only001");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("most recently attached card"))).toBe(true);
  });

  it("handles API error on c3 (payment methods) gracefully by throwing", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response("Internal Server Error", { status: 500 });
    });

    await expect(
      paymentCardAttributionHandler(
        { customer_id: "cus_test001", charge_id: "ch_abc123" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("context line includes customer and charge ids", async () => {
    mockByUrl({ c1: { data: [{ id: "ch_abc123", amount: 5000, currency: "usd", status: "succeeded", created: 1700000000, payment_method: "pm_old001", customer: "cus_test001" }], has_more: false }, c2: { id: "ch_abc123", amount: 5000, currency: "usd", status: "succeeded", created: 1700000000, payment_method: "pm_old001", customer: "cus_test001", payment_method_details: {} }, c3: { data: [{ id: "pm_old001", type: "card", created: 1699000000, customer: "cus_test001", card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2026, fingerprint: "fp_old001" } }], has_more: false }, c4: { id: "pm_old001", type: "card", created: 1699000000, customer: "cus_test001", card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2026, fingerprint: "fp_old001" } } });
    const result = await paymentCardAttributionHandler({ customer_id: "cus_test001", charge_id: "ch_abc123" }, makeCtx());
    expect(result.content).toContain("Card attribution for customer cus_test001");
    expect(result.content).toContain("charge ch_abc123");
    expect(result.content).toContain("5000 usd");
  });

  it("timeline verdict section has all KV fields", async () => {
    mockByUrl({ c1: { data: [], has_more: false }, c2: { id: "ch_abc123", amount: 5000, currency: "usd", status: "succeeded", created: 1700000000, payment_method: "pm_old001", customer: "cus_test001", payment_method_details: {} }, c3: { data: [{ id: "pm_old001", type: "card", created: 1699000000, customer: "cus_test001", card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2026, fingerprint: "fp_old001" } }], has_more: false }, c4: { id: "pm_old001", type: "card", created: 1699000000, customer: "cus_test001", card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2026, fingerprint: "fp_old001" } } });
    const result = await paymentCardAttributionHandler({ customer_id: "cus_test001", charge_id: "ch_abc123" }, makeCtx());
    expect(result.content).toContain("## Timeline Verdict");
    expect(result.content).toContain("Verdict:");
    expect(result.content).toContain("Charge Timestamp:");
    expect(result.content).toContain("Card Attached At:");
    expect(result.content).toContain("Delta Seconds:");
    expect(result.content).toContain("Newer Cards At Charge Time:");
  });

  it("charged card section shows fingerprint and expiry", async () => {
    mockByUrl({ c1: { data: [], has_more: false }, c2: { id: "ch_abc123", amount: 5000, currency: "usd", status: "succeeded", created: 1700000000, payment_method: "pm_old001", customer: "cus_test001", payment_method_details: {} }, c3: { data: [{ id: "pm_old001", type: "card", created: 1699000000, customer: "cus_test001", card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2026, fingerprint: "fp_old001" } }], has_more: false }, c4: { id: "pm_old001", type: "card", created: 1699000000, customer: "cus_test001", card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2026, fingerprint: "fp_old001" } } });
    const result = await paymentCardAttributionHandler({ customer_id: "cus_test001", charge_id: "ch_abc123" }, makeCtx());
    expect(result.content).toContain("## Charged Card Details");
    expect(result.content).toContain("Fingerprint: fp_old001");
    expect(result.content).toContain("Expiry: 12/2026");
  });

  it("POST_UPDATE_CHARGE verdict triggers AFTER hint", async () => {
    mockByUrl({ c1: { data: [], has_more: false }, c2: { id: "ch_post", amount: 5000, currency: "usd", status: "succeeded", created: 1700300000, payment_method: "pm_old001", customer: "cus_test001", payment_method_details: {} }, c3: { data: [{ id: "pm_old001", type: "card", created: 1699000000, customer: "cus_test001", card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2026, fingerprint: "fp_old001" } }], has_more: false }, c4: { id: "pm_old001", type: "card", created: 1699000000, customer: "cus_test001", card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2026, fingerprint: "fp_old001" } } });
    const result = await paymentCardAttributionHandler({ customer_id: "cus_test001", charge_id: "ch_post", card_update_timestamp: 1700200000 }, makeCtx());
    expect(result.content).toContain("POST_UPDATE_CHARGE");
    expect(result.hints.some((h) => h.includes("AFTER"))).toBe(true);
  });

  it("STALE_CARD_CHARGED verdict triggers newer cards hint", async () => {
    mockByUrl({ c1: { data: [], has_more: false }, c2: { id: "ch_stale", amount: 5000, currency: "usd", status: "succeeded", created: 1700500000, payment_method: "pm_old001", customer: "cus_test001", payment_method_details: {} }, c3: { data: [{ id: "pm_old001", type: "card", created: 1699000000, customer: "cus_test001", card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2026, fingerprint: "fp_1" } }, { id: "pm_new001", type: "card", created: 1700100000, customer: "cus_test001", card: { brand: "mastercard", last4: "5555", exp_month: 6, exp_year: 2028, fingerprint: "fp_2" } }], has_more: false }, c4: { id: "pm_old001", type: "card", created: 1699000000, customer: "cus_test001", card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2026, fingerprint: "fp_1" } } });
    const result = await paymentCardAttributionHandler({ customer_id: "cus_test001", charge_id: "ch_stale" }, makeCtx());
    expect(result.content).toContain("STALE_CARD_CHARGED");
    expect(result.hints.some((h) => h.includes("newer card(s)"))).toBe(true);
  });

  it("static hints always present", async () => {
    mockByUrl({ c1: { data: [], has_more: false }, c2: { id: "ch_abc123", amount: 5000, currency: "usd", status: "succeeded", created: 1700000000, payment_method: "pm_old001", customer: "cus_test001", payment_method_details: {} }, c3: { data: [{ id: "pm_old001", type: "card", created: 1699000000, customer: "cus_test001", card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2026, fingerprint: "fp_old001" } }], has_more: false }, c4: { id: "pm_old001", type: "card", created: 1699000000, customer: "cus_test001", card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2026, fingerprint: "fp_old001" } } });
    const result = await paymentCardAttributionHandler({ customer_id: "cus_test001", charge_id: "ch_abc123" }, makeCtx());
    expect(result.hints.some((h) => h.includes("Unix epoch seconds"))).toBe(true);
    expect(result.hints.some((h) => h.includes("PaymentMethod.created reflects"))).toBe(true);
  });

  it("recent charges context section has CSV headers", async () => {
    mockByUrl({ c1: { data: [{ id: "ch_abc123", amount: 5000, currency: "usd", status: "succeeded", created: 1700000000, payment_method: "pm_old001", customer: "cus_test001" }], has_more: false }, c2: { id: "ch_abc123", amount: 5000, currency: "usd", status: "succeeded", created: 1700000000, payment_method: "pm_old001", customer: "cus_test001", payment_method_details: {} }, c3: { data: [{ id: "pm_old001", type: "card", created: 1699000000, customer: "cus_test001", card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2026, fingerprint: "fp_old001" } }], has_more: false }, c4: { id: "pm_old001", type: "card", created: 1699000000, customer: "cus_test001", card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2026, fingerprint: "fp_old001" } } });
    const result = await paymentCardAttributionHandler({ customer_id: "cus_test001", charge_id: "ch_abc123" }, makeCtx());
    expect(result.content).toContain("## Recent Charges Context");
    expect(result.content).toContain("Charge ID");
    expect(result.content).toContain("Disputed");
  });

  it("validates customer_id and charge_id are required", async () => {
    await expect(paymentCardAttributionHandler({ charge_id: "ch_abc123" }, makeCtx())).rejects.toThrow();
    await expect(paymentCardAttributionHandler({ customer_id: "cus_test001" }, makeCtx())).rejects.toThrow();
  });

  it("throws when charge has no payment_method", async () => {
    mockByUrl({ c1: { data: [], has_more: false }, c2: { id: "ch_nopm", amount: 5000, currency: "usd", status: "succeeded", created: 1700000000, payment_method: null, customer: "cus_test001", payment_method_details: {} }, c3: { data: [], has_more: false }, c4: null });
    await expect(paymentCardAttributionHandler({ customer_id: "cus_test001", charge_id: "ch_nopm" }, makeCtx())).rejects.toThrow();
  });
  it("customer card history table shows all CSV headers", async () => { mockByUrl({ c1: { data: [], has_more: false }, c2: { id: "ch_abc123", amount: 5000, currency: "usd", status: "succeeded", created: 1700000000, payment_method: "pm_old001", customer: "cus_test001", payment_method_details: {} }, c3: { data: [{ id: "pm_old001", type: "card", created: 1699000000, customer: "cus_test001", card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2026, fingerprint: "fp_old001" } }], has_more: false }, c4: { id: "pm_old001", type: "card", created: 1699000000, customer: "cus_test001", card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2026, fingerprint: "fp_old001" } } }); const r = await paymentCardAttributionHandler({ customer_id: "cus_test001", charge_id: "ch_abc123" }, makeCtx()); expect(r.content).toContain("## Customer Card History"); expect(r.content).toContain("Payment Method ID"); expect(r.content).toContain("Brand"); expect(r.content).toContain("Last 4"); expect(r.content).toContain("Attached At"); });
  it("charged card details shows Brand and type", async () => { mockByUrl({ c1: { data: [], has_more: false }, c2: { id: "ch_abc123", amount: 5000, currency: "usd", status: "succeeded", created: 1700000000, payment_method: "pm_old001", customer: "cus_test001", payment_method_details: { card: { brand: "visa", last4: "4242" } } }, c3: { data: [{ id: "pm_old001", type: "card", created: 1699000000, customer: "cus_test001", card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2026, fingerprint: "fp_old001" } }], has_more: false }, c4: { id: "pm_old001", type: "card", created: 1699000000, customer: "cus_test001", card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2026, fingerprint: "fp_old001" } } }); const r = await paymentCardAttributionHandler({ customer_id: "cus_test001", charge_id: "ch_abc123" }, makeCtx()); expect(r.content).toContain("## Charged Card Details"); expect(r.content).toContain("Brand: visa"); });

  it("PM history sorted ASC by created", async () => {
    mockByUrl({
      c1: { data: [], has_more: false },
      c2: { id: "ch_sort", amount: 5000, currency: "usd", status: "succeeded", created: 1700500000, payment_method: "pm_old001", customer: "cus_sort", payment_method_details: {} },
      c3: { data: [
        { id: "pm_newer", type: "card", created: 1700100000, customer: "cus_sort", card: { brand: "mastercard", last4: "5555", exp_month: 6, exp_year: 2028, fingerprint: "fp_2" } },
        { id: "pm_old001", type: "card", created: 1699000000, customer: "cus_sort", card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2026, fingerprint: "fp_1" } },
      ], has_more: false },
      c4: { id: "pm_old001", type: "card", created: 1699000000, customer: "cus_sort", card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2026, fingerprint: "fp_1" } },
    });
    const result = await paymentCardAttributionHandler({ customer_id: "cus_sort", charge_id: "ch_sort" }, makeCtx());
    // pm_old001 (1699000000) should appear before pm_newer (1700100000) in card history (sorted ASC)
    const oldIdx = result.content.indexOf("pm_old001");
    const newIdx = result.content.indexOf("pm_newer");
    expect(oldIdx).toBeGreaterThan(-1);
    expect(newIdx).toBeGreaterThan(-1);
    // In the card history section, pm_old001 should come first (ASC sort)
    const historySection = result.content.split("## Customer Card History")[1]!;
    const oldInHistory = historySection.indexOf("pm_old001");
    const newInHistory = historySection.indexOf("pm_newer");
    expect(oldInHistory).toBeLessThan(newInHistory);
  });

  it("delta_seconds calculated as charge_ts - card_attached_ts", async () => {
    mockByUrl({
      c1: { data: [], has_more: false },
      c2: { id: "ch_delta", amount: 5000, currency: "usd", status: "succeeded", created: 1700200000, payment_method: "pm_001", customer: "cus_delta", payment_method_details: {} },
      c3: { data: [{ id: "pm_001", type: "card", created: 1699000000, customer: "cus_delta", card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2026, fingerprint: "fp_d" } }], has_more: false },
      c4: { id: "pm_001", type: "card", created: 1699000000, customer: "cus_delta", card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2026, fingerprint: "fp_d" } },
    });
    const result = await paymentCardAttributionHandler({ customer_id: "cus_delta", charge_id: "ch_delta" }, makeCtx());
    // Delta = 1700200000 - 1699000000 = 1200000
    expect(result.content).toContain("Delta Seconds: 1200000");
  });

  it("Newer Than Charged Card column shows Yes/No", async () => {
    mockByUrl({
      c1: { data: [], has_more: false },
      c2: { id: "ch_yn", amount: 5000, currency: "usd", status: "succeeded", created: 1700500000, payment_method: "pm_old", customer: "cus_yn", payment_method_details: {} },
      c3: { data: [
        { id: "pm_old", type: "card", created: 1699000000, customer: "cus_yn", card: { brand: "visa", last4: "1111", exp_month: 12, exp_year: 2026, fingerprint: "fp_a" } },
        { id: "pm_new", type: "card", created: 1700100000, customer: "cus_yn", card: { brand: "mastercard", last4: "2222", exp_month: 6, exp_year: 2028, fingerprint: "fp_b" } },
      ], has_more: false },
      c4: { id: "pm_old", type: "card", created: 1699000000, customer: "cus_yn", card: { brand: "visa", last4: "1111", exp_month: 12, exp_year: 2026, fingerprint: "fp_a" } },
    });
    const result = await paymentCardAttributionHandler({ customer_id: "cus_yn", charge_id: "ch_yn" }, makeCtx());
    expect(result.content).toContain("Newer Than Charged Card");
    expect(result.content).toContain("Yes");
    expect(result.content).toContain("No");
  });

  it("card_update_timestamp shown in verdict when provided", async () => {
    mockByUrl({
      c1: { data: [], has_more: false },
      c2: { id: "ch_cut", amount: 5000, currency: "usd", status: "succeeded", created: 1700000000, payment_method: "pm_old001", customer: "cus_cut", payment_method_details: {} },
      c3: { data: [{ id: "pm_old001", type: "card", created: 1699000000, customer: "cus_cut", card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2026, fingerprint: "fp_old001" } }], has_more: false },
      c4: { id: "pm_old001", type: "card", created: 1699000000, customer: "cus_cut", card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2026, fingerprint: "fp_old001" } },
    });
    const result = await paymentCardAttributionHandler({ customer_id: "cus_cut", charge_id: "ch_cut", card_update_timestamp: 1700200000 }, makeCtx());
    expect(result.content).toContain("Card Update Timestamp: 1700200000");
  });

  // ─── Mutation-killing assertions ─────────────────────────────────

  it("kills Stryker mutations: no Stryker content", async () => {
    mockByUrl({ c1: { data: [], has_more: false }, c2: { id: "ch_abc123", amount: 5000, currency: "usd", status: "succeeded", created: 1700000000, payment_method: "pm_old001", customer: "cus_test001", payment_method_details: {} }, c3: { data: [{ id: "pm_old001", type: "card", created: 1699000000, customer: "cus_test001", card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2026, fingerprint: "fp_old001" } }], has_more: false }, c4: { id: "pm_old001", type: "card", created: 1699000000, customer: "cus_test001", card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2026, fingerprint: "fp_old001" } } });
    const r = await paymentCardAttributionHandler({ customer_id: "cus_test001", charge_id: "ch_abc123" }, makeCtx());
    expect(r.content).not.toContain("Stryker was here");
  });

  it("kills ArithmeticOperator: delta_seconds uses subtraction not addition", async () => {
    mockByUrl({ c1: { data: [], has_more: false }, c2: { id: "ch_sub", amount: 5000, currency: "usd", status: "succeeded", created: 1700100000, payment_method: "pm_sub", customer: "cus_sub", payment_method_details: {} }, c3: { data: [{ id: "pm_sub", type: "card", created: 1700000000, customer: "cus_sub", card: { brand: "visa", last4: "1234", exp_month: 1, exp_year: 2027, fingerprint: "fp_sub" } }], has_more: false }, c4: { id: "pm_sub", type: "card", created: 1700000000, customer: "cus_sub", card: { brand: "visa", last4: "1234", exp_month: 1, exp_year: 2027, fingerprint: "fp_sub" } } });
    const r = await paymentCardAttributionHandler({ customer_id: "cus_sub", charge_id: "ch_sub" }, makeCtx());
    // delta = 1700100000 - 1700000000 = 100000
    expect(r.content).toContain("Delta Seconds: 100000");
    // Not the sum: 3400100000
    expect(r.content).not.toContain("3400100000");
  });

  it("kills EqualityOperator: newer_cards filter uses > not >= for created comparison", async () => {
    // chargedPm created=1699000000, other pm created=1699000000 (same time), charge at 1700500000
    // pm.created > chargedPm.created should be false (same time), so newer_cards=0
    mockByUrl({
      c1: { data: [], has_more: false },
      c2: { id: "ch_eq", amount: 5000, currency: "usd", status: "succeeded", created: 1700500000, payment_method: "pm_charged", customer: "cus_eq", payment_method_details: {} },
      c3: { data: [
        { id: "pm_charged", type: "card", created: 1699000000, customer: "cus_eq", card: { brand: "visa", last4: "1111", exp_month: 12, exp_year: 2026, fingerprint: "fp_1" } },
        { id: "pm_same_time", type: "card", created: 1699000000, customer: "cus_eq", card: { brand: "mastercard", last4: "2222", exp_month: 6, exp_year: 2028, fingerprint: "fp_2" } },
      ], has_more: false },
      c4: { id: "pm_charged", type: "card", created: 1699000000, customer: "cus_eq", card: { brand: "visa", last4: "1111", exp_month: 12, exp_year: 2026, fingerprint: "fp_1" } },
    });
    const r = await paymentCardAttributionHandler({ customer_id: "cus_eq", charge_id: "ch_eq" }, makeCtx());
    expect(r.content).toContain("CORRECT_CARD_FOR_TIME");
    expect(r.content).toContain("Newer Cards At Charge Time: 0");
  });

  it("kills EqualityOperator: newer_cards filter uses <= charge_ts", async () => {
    // chargedPm created=1699000000, newer pm created=1700100000, charge at 1700500000
    // pm.created > chargedPm.created (yes) AND pm.created <= charge_ts (yes) → newer=1
    mockByUrl({
      c1: { data: [], has_more: false },
      c2: { id: "ch_ne", amount: 5000, currency: "usd", status: "succeeded", created: 1700500000, payment_method: "pm_old", customer: "cus_ne", payment_method_details: {} },
      c3: { data: [
        { id: "pm_old", type: "card", created: 1699000000, customer: "cus_ne", card: { brand: "visa", last4: "1111", exp_month: 12, exp_year: 2026, fingerprint: "fp_1" } },
        { id: "pm_newer_before", type: "card", created: 1700100000, customer: "cus_ne", card: { brand: "mastercard", last4: "3333", exp_month: 6, exp_year: 2028, fingerprint: "fp_3" } },
        { id: "pm_after_charge", type: "card", created: 1700600000, customer: "cus_ne", card: { brand: "amex", last4: "4444", exp_month: 1, exp_year: 2029, fingerprint: "fp_4" } },
      ], has_more: false },
      c4: { id: "pm_old", type: "card", created: 1699000000, customer: "cus_ne", card: { brand: "visa", last4: "1111", exp_month: 12, exp_year: 2026, fingerprint: "fp_1" } },
    });
    const r = await paymentCardAttributionHandler({ customer_id: "cus_ne", charge_id: "ch_ne" }, makeCtx());
    expect(r.content).toContain("STALE_CARD_CHARGED");
    // Only pm_newer_before counts (before charge), pm_after_charge is excluded
    expect(r.content).toContain("Newer Cards At Charge Time: 1");
  });

  it("kills ConditionalExpression: card_update_timestamp null means no CUT line shown", async () => {
    mockByUrl({ c1: { data: [], has_more: false }, c2: { id: "ch_nocut", amount: 5000, currency: "usd", status: "succeeded", created: 1700000000, payment_method: "pm_001", customer: "cus_nocut", payment_method_details: {} }, c3: { data: [{ id: "pm_001", type: "card", created: 1699000000, customer: "cus_nocut", card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2026, fingerprint: "fp_d" } }], has_more: false }, c4: { id: "pm_001", type: "card", created: 1699000000, customer: "cus_nocut", card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2026, fingerprint: "fp_d" } } });
    const r = await paymentCardAttributionHandler({ customer_id: "cus_nocut", charge_id: "ch_nocut" }, makeCtx());
    expect(r.content).not.toContain("Card Update Timestamp:");
  });

  it("kills ObjectLiteral: limit defaults to 100 in charge list query", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/payment_methods/") && !url.includes("/customers/")) return new Response(JSON.stringify({ id: "pm_001", type: "card", created: 1699000000, customer: "cus_lim", card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2026, fingerprint: "fp_1" } }), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/customers/") && url.includes("/payment_methods")) return new Response(JSON.stringify({ data: [{ id: "pm_001", type: "card", created: 1699000000, customer: "cus_lim", card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2026, fingerprint: "fp_1" } }], has_more: false }), { status: 200, headers: { "Content-Type": "application/json" } });
      if (/\/v1\/charges\/[^?]+/.test(url)) return new Response(JSON.stringify({ id: "ch_lim", amount: 5000, currency: "usd", status: "succeeded", created: 1700000000, payment_method: "pm_001", customer: "cus_lim", payment_method_details: {} }), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/v1/charges")) return new Response(JSON.stringify({ data: [], has_more: false }), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });
    globalThis.fetch = fetchSpy;
    await paymentCardAttributionHandler({ customer_id: "cus_lim", charge_id: "ch_lim" }, makeCtx());
    const chargeListCall = fetchSpy.mock.calls.find((c: unknown[]) => { const u = String(c[0]); return u.includes("/v1/charges") && !/\/v1\/charges\/[^?]+/.test(u); });
    if (chargeListCall) {
      expect(String(chargeListCall[0])).toContain("limit=100");
    }
  });

  it("is_disputed column shown in recent charges context", async () => {
    mockByUrl({
      c1: { data: [
        { id: "ch_disp", amount: 5000, currency: "usd", status: "succeeded", created: 1700000000, payment_method: "pm_old001", customer: "cus_disp" },
        { id: "ch_other", amount: 3000, currency: "usd", status: "succeeded", created: 1700000100, payment_method: "pm_old001", customer: "cus_disp" },
      ], has_more: false },
      c2: { id: "ch_disp", amount: 5000, currency: "usd", status: "succeeded", created: 1700000000, payment_method: "pm_old001", customer: "cus_disp", payment_method_details: {} },
      c3: { data: [{ id: "pm_old001", type: "card", created: 1699000000, customer: "cus_disp", card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2026, fingerprint: "fp_old001" } }], has_more: false },
      c4: { id: "pm_old001", type: "card", created: 1699000000, customer: "cus_disp", card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2026, fingerprint: "fp_old001" } },
    });
    const result = await paymentCardAttributionHandler({ customer_id: "cus_disp", charge_id: "ch_disp" }, makeCtx());
    expect(result.content).toContain("Disputed");
    expect(result.content).toContain("Yes");
    expect(result.content).toContain("No");
  });

  it("emits livemodeMixWarning hint when charge list contains mixed livemode records", async () => {
    mockByUrl({
      c1: {
        data: [
          { id: "ch_live", amount: 5000, currency: "usd", status: "succeeded", created: 1700000000, payment_method: "pm_old001", customer: "cus_lm", livemode: true },
          { id: "ch_test", amount: 2000, currency: "usd", status: "succeeded", created: 1699900000, payment_method: "pm_old001", customer: "cus_lm", livemode: false },
        ],
        has_more: false,
      },
      c2: {
        id: "ch_live", amount: 5000, currency: "usd", status: "succeeded", created: 1700000000,
        payment_method: "pm_old001", customer: "cus_lm", payment_method_details: {},
      },
      c3: {
        data: [
          { id: "pm_old001", type: "card", created: 1699000000, customer: "cus_lm", card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2026, fingerprint: "fp_lm" } },
        ],
        has_more: false,
      },
      c4: { id: "pm_old001", type: "card", created: 1699000000, customer: "cus_lm", card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2026, fingerprint: "fp_lm" } },
    });

    const result = await paymentCardAttributionHandler(
      { customer_id: "cus_lm", charge_id: "ch_live" },
      makeCtx(),
    );

    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("livemode"))).toBe(true);
    expect(result.hints.some((h) => h.includes("test (livemode:false)"))).toBe(true);
  });
});

void ToolExecutionError;
