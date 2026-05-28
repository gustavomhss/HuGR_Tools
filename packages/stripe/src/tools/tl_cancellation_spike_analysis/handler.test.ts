import { describe, it, expect, vi, afterEach } from "vitest";
import { cancellationSpikeAnalysisHandler } from "./handler.js";
import { StripeClient } from "../../stripe/client.js";
import type { ToolContext } from "../../server.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext {
  return { stripe: new StripeClient({ apiToken: "sk_test_token_for_unit_tests_only_1234567890" }) };
}

const C1_HAPPY: unknown = {
  data: [
    {
      id: "sub_001",
      customer: "cus_001",
      status: "canceled",
      cancellation_details: { reason: "too_expensive", comment: null },
      cancel_at_period_end: false,
      ended_at: 1710000000,
      created: 1710000000,
      items: { data: [{ price: { id: "price_basic", unit_amount: 2900, currency: "usd", nickname: "Basic", recurring: { interval: "month", interval_count: 1 } } }] },
    },
    {
      id: "sub_002",
      customer: "cus_002",
      status: "canceled",
      cancellation_details: { reason: "payment_failure", comment: null },
      cancel_at_period_end: false,
      ended_at: 1710001000,
      created: 1710001000,
      items: { data: [{ price: { id: "price_pro", unit_amount: 9900, currency: "usd", nickname: "Pro", recurring: { interval: "month", interval_count: 1 } } }] },
    },
  ],
  has_more: false,
};

const C2_HAPPY: unknown = {
  data: [
    { id: "cus_001", email: "alice@example.com", name: "Alice Smith", created: 1700000000, metadata: {}, description: null },
    { id: "cus_002", email: "bob@example.com", name: "Bob Jones", created: 1705000000, metadata: {}, description: null },
  ],
  has_more: false,
};

function mockByUrl(responses: Record<string, unknown>, statusOverrides: Record<string, number> = {}) {
  return vi.fn(async (input: unknown) => {
    const url = String(input);
    for (const [key, data] of Object.entries(responses)) {
      if (url.includes(key)) {
        const status = statusOverrides[key] ?? 200;
        if (status >= 400) return new Response(JSON.stringify(data), { status });
        return new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
      }
    }
    return new Response("{}", { status: 404 });
  });
}

// ─── Tests ───────────────────────────────────────────────────────

describe("cancellationSpikeAnalysisHandler", () => {
  it("returns cancellation spike analysis with voluntary and involuntary churn classified correctly", async () => {
    globalThis.fetch = mockByUrl({ "subscriptions": C1_HAPPY, "customers": C2_HAPPY });

    const result = await cancellationSpikeAnalysisHandler(
      { window_start: 1709900000, window_end: 1710100000 },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Cancellation Spike Summary");
    expect(result.content).toContain("Total Cancellations: 2");
    expect(result.content).toContain("Voluntary: 1");
    expect(result.content).toContain("Involuntary: 1");
    expect(result.content).toContain("too_expensive");
    expect(result.content).toContain("payment_failure");
    expect(result.content).toContain("VOLUNTARY");
    expect(result.content).toContain("INVOLUNTARY");
    expect(result.content).toContain("Canceled Subscriptions");
    expect(result.content).toContain("alice@example.com");
    expect(result.content).toContain("bob@example.com");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.content).toContain("Reason Code");
    expect(result.content).toContain("Churn Type");
    expect(result.content).toContain("Count");
    // CSV headers
    expect(result.content).toContain("Subscription ID");
    expect(result.content).toContain("Email");
    expect(result.content).toContain("Plan");
    expect(result.content).toContain("MRR Impact");
    expect(result.content).toContain("MRR");
    expect(result.content).toContain("Canceled At");
    // KV labels in summary
    expect(result.content).toContain("Unknown: 0");
    expect(result.content).toContain("Total MRR Impact:");
    expect(result.content).toContain("Voluntary MRR Impact:");
    expect(result.content).toContain("Involuntary MRR Impact:");
    // Reason Breakdown section
    expect(result.content).toContain("## Cancellation Reason Breakdown");
    // Section headers
    expect(result.content).toContain("## Cancellation Spike Summary");
    expect(result.content).toContain("## Canceled Subscriptions");
    // Context line
    expect(result.content).toContain("Showing 2 cancellations");
    expect(result.content).toContain("1 voluntary");
    expect(result.content).toContain("1 involuntary");
    expect(result.content).toContain("0 unknown");
    // CSV headers for reason breakdown
    expect(result.content).toContain("MRR Impact");
    // CSV headers for subscriptions
    expect(result.content).toContain("Customer");
    expect(result.content).toContain("Reason");
    // Sort order: most frequent reason first (both have count=1, alphabetical or first-seen)
    // Static hints
    expect(result.hints.some((h) => h.includes("Voluntary reason codes"))).toBe(true);
    expect(result.hints.some((h) => h.includes("MRR values"))).toBe(true);
    expect(result.hints.some((h) => h.includes("cancel_at_period_end"))).toBe(true);
    expect(result.hints.some((h) => h.includes("maximum of 100"))).toBe(true);
    expect(result.hints.length).toBeGreaterThan(0);
    // Conditional: has_more=false so no pagination hint
    expect(result.hints.some((h) => h.includes("More than"))).toBe(false);
    // Conditional: unknown_count=0 so no unknown hint
    expect(result.hints.some((h) => h.includes("no reason code recorded"))).toBe(false);
    // Conditional: not empty so no "No canceled subscriptions" hint
    expect(result.hints.some((h) => h.includes("No canceled subscriptions found"))).toBe(false);
  });

  it("involuntary exceeding voluntary triggers dunning hint", async () => {
    const C1_INVOL: unknown = {
      data: [
        { id: "sub_a", customer: "cus_a", status: "canceled", cancellation_details: { reason: "payment_failure", comment: null }, cancel_at_period_end: false, ended_at: 1710000000, created: 1710000000, items: { data: [{ price: { id: "price_x", unit_amount: 2900, currency: "usd", nickname: "Basic", recurring: { interval: "month", interval_count: 1 } } }] } },
        { id: "sub_b", customer: "cus_b", status: "canceled", cancellation_details: { reason: "payment_failure", comment: null }, cancel_at_period_end: false, ended_at: 1710001000, created: 1710001000, items: { data: [{ price: { id: "price_x", unit_amount: 2900, currency: "usd", nickname: "Basic", recurring: { interval: "month", interval_count: 1 } } }] } },
        { id: "sub_c", customer: "cus_c", status: "canceled", cancellation_details: { reason: "too_expensive", comment: null }, cancel_at_period_end: false, ended_at: 1710002000, created: 1710002000, items: { data: [{ price: { id: "price_x", unit_amount: 2900, currency: "usd", nickname: "Basic", recurring: { interval: "month", interval_count: 1 } } }] } },
      ],
      has_more: false,
    };
    globalThis.fetch = mockByUrl({ "subscriptions": C1_INVOL, "customers": { data: [], has_more: false } });

    const result = await cancellationSpikeAnalysisHandler(
      { window_start: 1709900000, window_end: 1710100000 },
      makeCtx(),
    );

    expect(result.content).toContain("Involuntary: 2");
    expect(result.content).toContain("Voluntary: 1");
    expect(result.hints.some((h) => h.includes("Involuntary cancellations") && h.includes("exceed voluntary"))).toBe(true);
    expect(result.hints.some((h) => h.includes("dunning"))).toBe(true);
  });

  it("unknown reason codes are counted and trigger hint", async () => {
    const C1_UNKNOWN: unknown = {
      data: [
        { id: "sub_u1", customer: "cus_u1", status: "canceled", cancellation_details: { reason: null, comment: null }, cancel_at_period_end: false, ended_at: 1710000000, created: 1710000000, items: { data: [{ price: { id: "price_x", unit_amount: 2900, currency: "usd", nickname: "Basic", recurring: { interval: "month", interval_count: 1 } } }] } },
      ],
      has_more: false,
    };
    globalThis.fetch = mockByUrl({ "subscriptions": C1_UNKNOWN, "customers": { data: [], has_more: false } });

    const result = await cancellationSpikeAnalysisHandler(
      { window_start: 1709900000, window_end: 1710100000 },
      makeCtx(),
    );

    expect(result.content).toContain("Unknown: 1");
    expect(result.hints.some((h) => h.includes("no reason code recorded"))).toBe(true);
  });

  it("raises error when subscription list API returns 500", async () => {
    globalThis.fetch = vi.fn(async () => new Response("Internal Server Error", { status: 500 }));

    await expect(
      cancellationSpikeAnalysisHandler({ window_start: 1709900000, window_end: 1710100000 }, makeCtx()),
    ).rejects.toThrow();
  });

  it("handles empty cancellation window and returns zero-count analysis", async () => {
    globalThis.fetch = mockByUrl({
      "subscriptions": { data: [], has_more: false },
      "customers": C2_HAPPY,
    });

    const result = await cancellationSpikeAnalysisHandler(
      { window_start: 1709900000, window_end: 1710100000 },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Total Cancellations: 0");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("No canceled subscriptions found"))).toBe(true);
  });

  it("degrades gracefully when customer enrichment call fails", async () => {
    const c1Data: unknown = {
      data: [
        {
          id: "sub_001",
          customer: "cus_001",
          status: "canceled",
          cancellation_details: { reason: "switched_service", comment: null },
          cancel_at_period_end: false,
          ended_at: 1710000000,
          created: 1710000000,
          items: { data: [{ price: { id: "price_basic", unit_amount: 2900, currency: "usd", nickname: "Basic", recurring: { interval: "month", interval_count: 1 } } }] },
        },
      ],
      has_more: false,
    };

    globalThis.fetch = vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url.includes("customers")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      return new Response(JSON.stringify(c1Data), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await cancellationSpikeAnalysisHandler(
      { window_start: 1709900000, window_end: 1710100000 },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Total Cancellations: 1");
    expect(result.content).toContain("Canceled Subscriptions");
    expect(result.content).toContain("switched_service");
    expect(result.content).toContain("VOLUNTARY");
    expect(result.content).toContain("Voluntary: 1");
    // Email should be — since customer enrichment failed
    expect(result.content).toContain("—");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("unavailable"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Customer"))).toBe(true);
  });

  it("has_more triggers pagination hint", async () => {
    const C1_PAGINATED: unknown = {
      data: [
        { id: "sub_p", customer: "cus_p", status: "canceled", cancellation_details: { reason: "too_expensive", comment: null }, cancel_at_period_end: false, ended_at: 1710000000, created: 1710000000, items: { data: [{ price: { id: "price_x", unit_amount: 2900, currency: "usd", nickname: "Basic", recurring: { interval: "month", interval_count: 1 } } }] } },
      ],
      has_more: true,
    };
    globalThis.fetch = mockByUrl({ "subscriptions": C1_PAGINATED, "customers": { data: [], has_more: false } });
    const result = await cancellationSpikeAnalysisHandler(
      { window_start: 1709900000, window_end: 1710100000, limit: 1 },
      makeCtx(),
    );
    expect(result.hints.some((h) => h.includes("More than"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Narrow the time window"))).toBe(true);
  });

  it("kills string literal mutants: cancellation reason categories and static hints", async () => {
    globalThis.fetch = mockByUrl({ "/v1/subscriptions": C1_HAPPY, "/v1/prices": C2_HAPPY });
    const r = await cancellationSpikeAnalysisHandler({ window_start: 1709900000, window_end: 1710100000 }, makeCtx());
    // Cancellation reason categories present
    expect(r.content).toContain("too_expensive");
    // Static hints
    expect(r.hints.some((h: string) => h.includes("cancel_at_period_end=true subscriptions are included"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Stripe returns a maximum of 100 subscriptions"))).toBe(true);
  });

  it("kills all surviving mutants: string literals, conditionals, sort, arithmetic", async () => {
    globalThis.fetch = mockByUrl({ "subscriptions": C1_HAPPY, "customers": C2_HAPPY });
    const r = await cancellationSpikeAnalysisHandler({ window_start: 1709900000, window_end: 1710100000 }, makeCtx());
    // All string literal kills
    expect(r.content).not.toContain("Stryker was here");
    // Section headers
    expect(r.content).toContain("## Cancellation Spike Summary");
    expect(r.content).toContain("## Cancellation Reason Breakdown");
    expect(r.content).toContain("## Canceled Subscriptions");
    // Summary KV labels
    expect(r.content).toContain("Total Cancellations:");
    expect(r.content).toContain("Voluntary:");
    expect(r.content).toContain("Involuntary:");
    expect(r.content).toContain("Unknown:");
    expect(r.content).toContain("Total MRR Impact:");
    expect(r.content).toContain("Voluntary MRR Impact:");
    expect(r.content).toContain("Involuntary MRR Impact:");
    // Reason Breakdown CSV headers
    expect(r.content).toContain("Reason Code");
    expect(r.content).toContain("Churn Type");
    expect(r.content).toContain("Count");
    expect(r.content).toContain("MRR Impact");
    // Subscription CSV headers
    expect(r.content).toContain("Subscription ID");
    expect(r.content).toContain("Customer");
    expect(r.content).toContain("Email");
    expect(r.content).toContain("Reason");
    expect(r.content).toContain("Plan");
    expect(r.content).toContain("MRR");
    expect(r.content).toContain("Canceled At");
    // Data values
    expect(r.content).toContain("sub_001");
    expect(r.content).toContain("sub_002");
    expect(r.content).toContain("alice@example.com");
    expect(r.content).toContain("bob@example.com");
    expect(r.content).toContain("VOLUNTARY");
    expect(r.content).toContain("INVOLUNTARY");
    expect(r.content).toContain("payment_failure");
    expect(r.content).toContain("too_expensive");
    expect(r.content).toContain("Basic");
    expect(r.content).toContain("Pro");
    // Context line
    expect(r.content).toContain("Showing 2 cancellations");
    expect(r.content).toContain("1 voluntary");
    expect(r.content).toContain("1 involuntary");
    expect(r.content).toContain("0 unknown");
    // formatCents: $29.00 USD and $99.00 USD
    expect(r.content).toContain("$29.00 USD");
    expect(r.content).toContain("$99.00 USD");
    // Static hints full text
    expect(r.hints.some((h: string) => h.includes("Voluntary reason codes: customer_service, low_quality, missing_features, other, switched_service, too_expensive, unused"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Involuntary reason code: payment_failure"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("MRR values are in the smallest currency unit"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Annual plans are NOT normalized to monthly MRR"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("cancel_at_period_end=true subscriptions are included"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Stripe returns a maximum of 100 subscriptions per page"))).toBe(true);
  });

  it("plan_id filter is forwarded to API", async () => {
    let capturedUrl = "";
    globalThis.fetch = vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url.includes("subscriptions") && !capturedUrl) capturedUrl = url;
      return new Response(JSON.stringify({ data: [], has_more: false }), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    await cancellationSpikeAnalysisHandler({ window_start: 1709900000, window_end: 1710100000, plan_id: "price_test123" }, makeCtx());
    expect(capturedUrl).toContain("price=price_test123");
  });

  it("all voluntary reason codes recognized as VOLUNTARY", async () => {
    const reasons = ["customer_service", "low_quality", "missing_features", "other", "switched_service", "too_expensive", "unused"];
    for (const reason of reasons) {
      const data: unknown = {
        data: [{ id: `sub_${reason}`, customer: "cus_v", status: "canceled", cancellation_details: { reason, comment: null }, cancel_at_period_end: false, ended_at: 1710000000, created: 1710000000, items: { data: [{ price: { id: "price_x", unit_amount: 1000, currency: "usd", nickname: null, recurring: { interval: "month", interval_count: 1 } } }] } }],
        has_more: false,
      };
      globalThis.fetch = mockByUrl({ "subscriptions": data, "customers": { data: [], has_more: false } });
      const r = await cancellationSpikeAnalysisHandler({ window_start: 1709900000, window_end: 1710100000 }, makeCtx());
      expect(r.content).toContain("VOLUNTARY");
      expect(r.content).not.toContain("INVOLUNTARY");
    }
  });

  it("sort: enriched subscriptions sorted by ended_at DESC", async () => {
    const data: unknown = {
      data: [
        { id: "sub_old", customer: "cus_a", status: "canceled", cancellation_details: { reason: "too_expensive", comment: null }, cancel_at_period_end: false, ended_at: 1710000000, created: 1710000000, items: { data: [{ price: { id: "price_x", unit_amount: 1000, currency: "usd", nickname: null, recurring: { interval: "month", interval_count: 1 } } }] } },
        { id: "sub_new", customer: "cus_b", status: "canceled", cancellation_details: { reason: "too_expensive", comment: null }, cancel_at_period_end: false, ended_at: 1710100000, created: 1710100000, items: { data: [{ price: { id: "price_x", unit_amount: 1000, currency: "usd", nickname: null, recurring: { interval: "month", interval_count: 1 } } }] } },
      ],
      has_more: false,
    };
    globalThis.fetch = mockByUrl({ "subscriptions": data, "customers": { data: [], has_more: false } });
    const r = await cancellationSpikeAnalysisHandler({ window_start: 1709900000, window_end: 1710200000 }, makeCtx());
    const newIdx = r.content.indexOf("sub_new");
    const oldIdx = r.content.indexOf("sub_old");
    expect(newIdx).toBeLessThan(oldIdx);
  });

  it("kills ArithmeticOperator mutants: formatCents and formatTs math", async () => {
    globalThis.fetch = mockByUrl({ "subscriptions": C1_HAPPY, "customers": C2_HAPPY });
    const r = await cancellationSpikeAnalysisHandler({ window_start: 1709900000, window_end: 1710100000 }, makeCtx());
    expect(r.content).not.toContain("Stryker was here");
    // formatCents: 2900/100 = $29.00 USD, 9900/100 = $99.00 USD
    expect(r.content).toContain("$29.00 USD");
    expect(r.content).toContain("$99.00 USD");
    // formatTs: ts * 1000 → Date → ISO → split T → [0]
    // ended_at 1710000000 → 2024-03-09
    expect(r.content).toMatch(/\d{4}-\d{2}-\d{2}/);
    // Total MRR: 2900 + 9900 = 12800 → $128.00 USD
    expect(r.content).toContain("$128.00 USD");
  });

  it("kills LogicalOperator/OptionalChaining mutants: price field extraction", async () => {
    // Sub with no price → fallback to defaults
    const C1_NO_PRICE: unknown = {
      data: [{
        id: "sub_np", customer: "cus_np", status: "canceled",
        cancellation_details: { reason: "other", comment: null },
        cancel_at_period_end: true, ended_at: null, created: 1710000000,
        items: { data: [{ price: null }] },
      }],
      has_more: false,
    };
    globalThis.fetch = mockByUrl({ "subscriptions": C1_NO_PRICE, "customers": { data: [], has_more: false } });
    const r = await cancellationSpikeAnalysisHandler({ window_start: 1709900000, window_end: 1710100000 }, makeCtx());
    // price_id defaults to "", unit_amount to 0, currency to "usd", interval to "month"
    expect(r.content).toContain("$0.00 USD");
    expect(r.content).toContain("VOLUNTARY");
    // ended_at null → formatTs → "—"
    expect(r.content).toContain("—");
    expect(r.content).not.toContain("Stryker was here");
  });

  it("kills ConditionalExpression mutants: UNKNOWN churn type for unrecognized reason", async () => {
    const C1_WEIRD: unknown = {
      data: [{
        id: "sub_weird", customer: "cus_w", status: "canceled",
        cancellation_details: { reason: "some_custom_reason", comment: null },
        cancel_at_period_end: false, ended_at: 1710000000, created: 1710000000,
        items: { data: [{ price: { id: "price_y", unit_amount: 5000, currency: "usd", nickname: "Custom", recurring: { interval: "year", interval_count: 1 } } }] },
      }],
      has_more: false,
    };
    globalThis.fetch = mockByUrl({ "subscriptions": C1_WEIRD, "customers": { data: [], has_more: false } });
    const r = await cancellationSpikeAnalysisHandler({ window_start: 1709900000, window_end: 1710100000 }, makeCtx());
    expect(r.content).toContain("UNKNOWN");
    expect(r.content).toContain("Unknown: 1");
    expect(r.content).toContain("some_custom_reason");
    expect(r.hints.some((h: string) => h.includes("no reason code recorded"))).toBe(true);
    expect(r.content).not.toContain("Stryker was here");
  });

  it("kills UpdateOperator and AssignmentOperator: reason breakdown count and mrr accumulation", async () => {
    // Same reason twice: count should be 2, mrr should sum
    const C1_SAME: unknown = {
      data: [
        { id: "sub_s1", customer: "cus_s1", status: "canceled", cancellation_details: { reason: "too_expensive", comment: null }, cancel_at_period_end: false, ended_at: 1710000000, created: 1710000000, items: { data: [{ price: { id: "price_a", unit_amount: 3000, currency: "usd", nickname: null, recurring: { interval: "month", interval_count: 1 } } }] } },
        { id: "sub_s2", customer: "cus_s2", status: "canceled", cancellation_details: { reason: "too_expensive", comment: null }, cancel_at_period_end: false, ended_at: 1710001000, created: 1710001000, items: { data: [{ price: { id: "price_b", unit_amount: 7000, currency: "usd", nickname: null, recurring: { interval: "month", interval_count: 1 } } }] } },
      ],
      has_more: false,
    };
    globalThis.fetch = mockByUrl({ "subscriptions": C1_SAME, "customers": { data: [], has_more: false } });
    const r = await cancellationSpikeAnalysisHandler({ window_start: 1709900000, window_end: 1710100000 }, makeCtx());
    // Reason breakdown: too_expensive appears with count=2 and mrr=3000+7000=10000=$100.00
    expect(r.content).toContain("too_expensive");
    expect(r.content).toContain("$100.00 USD");
    expect(r.content).toContain("Total Cancellations: 2");
    expect(r.content).toContain("Voluntary: 2");
    expect(r.content).not.toContain("Stryker was here");
  });

});
