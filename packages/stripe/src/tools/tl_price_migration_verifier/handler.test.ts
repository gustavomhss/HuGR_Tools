import { describe, it, expect, vi, afterEach } from "vitest";
import { priceMigrationVerifierHandler } from "./handler.js";
import { StripeClient } from "../../stripe/client.js";
import type { ToolContext } from "../../server.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext {
  return { stripe: new StripeClient({ apiToken: "sk_test_token_for_unit_tests_only_1234567890" }) };
}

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

// ─── Mock data ────────────────────────────────────────────────────

const C1_HAPPY: unknown = {
  object: "list",
  data: [
    {
      id: "sub_new1",
      status: "active",
      customer: "cus_abc123",
      current_period_end: 1748736000,
      items: { data: [{ id: "si_1", price: { id: "price_new123", unit_amount: 4999, currency: "usd" } }] },
      created: 1746144000,
    },
    {
      id: "sub_new2",
      status: "active",
      customer: "cus_def456",
      current_period_end: 1748736000,
      items: { data: [{ id: "si_2", price: { id: "price_new123", unit_amount: 4999, currency: "usd" } }] },
      created: 1746144000,
    },
  ],
  has_more: false,
};

const C2_EMPTY: unknown = { object: "list", data: [], has_more: false };

const C3_HAPPY: unknown = {
  id: "price_new123",
  unit_amount: 4999,
  currency: "usd",
  type: "recurring",
  active: true,
  product: "prod_abc",
  recurring: { interval: "month", interval_count: 1 },
  nickname: "Pro Monthly v2",
};

const C4_HAPPY: unknown = {
  object: "list",
  data: [
    {
      id: "in_001",
      subscription: "sub_new1",
      customer: "cus_abc123",
      amount_due: 4999,
      currency: "usd",
      status: "paid",
      lines: { data: [{ id: "il_1", price: { id: "price_new123", unit_amount: 4999 }, quantity: 1, amount: 4999 }] },
      created: 1746144000,
    },
  ],
  has_more: false,
};

// ─── Tests ────────────────────────────────────────────────────────

describe("priceMigrationVerifierHandler", () => {
  it("successfully verifies complete migration with correct invoice amounts", async () => {
    globalThis.fetch = mockByUrl({
      "v1/invoices": C4_HAPPY,
      "v1/prices/": C3_HAPPY,
      "price_new123": C1_HAPPY,
      "price_old456": C2_EMPTY,
    });

    const result = await priceMigrationVerifierHandler(
      { old_price_id: "price_old456", new_price_id: "price_new123", limit: 20, invoice_sample_limit: 3 },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Total Migrated: 2");
    expect(result.content).toContain("Total Exceptions: 0");
    expect(result.content).toContain("100.0%");
    expect(result.content).toContain("sub_new1");
    expect(result.content).toContain("sub_new2");
    expect(result.content).toContain("in_001");
    expect(result.content).toContain("price_match");
    expect(result.content).toContain("true");
    expect(Array.isArray(result.hints)).toBe(true);
    // Section headers
    expect(result.content).toContain("Migration Summary");
    expect(result.content).toContain("Exception Subscriptions");
    // Static hints content
    expect(result.hints.some((h) => h.includes("Subscription statuses"))).toBe(true);
    expect(result.hints.some((h) => h.includes("active"))).toBe(true);

    expect(result.hints.length).toBeGreaterThan(0);

  });

  it("raises error when primary subscriptions API returns 500", async () => {
    globalThis.fetch = vi.fn(async () => new Response("Internal Server Error", { status: 500 }));

    await expect(
      priceMigrationVerifierHandler(
        { old_price_id: "price_old456", new_price_id: "price_new123" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("detects partial migration with exception subscriptions on old price", async () => {
    const c1Partial: unknown = {
      object: "list",
      data: [
        {
          id: "sub_new1",
          status: "active",
          customer: "cus_abc123",
          current_period_end: 1748736000,
          items: { data: [{ id: "si_1", price: { id: "price_new123", unit_amount: 4999, currency: "usd" } }] },
          created: 1746144000,
        },
      ],
      has_more: false,
    };
    const c2Partial: unknown = {
      object: "list",
      data: [
        { id: "sub_old1", status: "active", customer: "cus_ghi789", current_period_end: 1748736000, created: 1743465600 },
        { id: "sub_old2", status: "active", customer: "cus_jkl012", current_period_end: 1748736000, created: 1743465600 },
      ],
      has_more: false,
    };

    globalThis.fetch = mockByUrl({
      "v1/invoices": C4_HAPPY,
      "v1/prices/": C3_HAPPY,
      "price_new123": c1Partial,
      "price_old456": c2Partial,
    });

    const result = await priceMigrationVerifierHandler(
      { old_price_id: "price_old456", new_price_id: "price_new123", limit: 20, invoice_sample_limit: 3 },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Total Migrated: 1");
    expect(result.content).toContain("Total Exceptions: 2");
    expect(result.content).toContain("33.3%");
    expect(result.content).toContain("sub_old1");
    expect(result.content).toContain("sub_old2");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some(h => h.includes("still on the old price"))).toBe(true);

  });

  it("degrades gracefully when price lookup returns 404", async () => {
    const c1Single: unknown = {
      object: "list",
      data: [
        {
          id: "sub_new1",
          status: "active",
          customer: "cus_abc123",
          current_period_end: 1748736000,
          items: { data: [{ id: "si_1", price: { id: "price_new123", unit_amount: 4999, currency: "usd" } }] },
          created: 1746144000,
        },
      ],
      has_more: false,
    };

    globalThis.fetch = vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url.includes("v1/prices/")) {
        return new Response(JSON.stringify({ error: { type: "invalid_request_error", message: "No such price: price_new123" } }), { status: 404 });
      }
      if (url.includes("v1/invoices")) {
        return new Response(JSON.stringify(C4_HAPPY), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url.includes("price_new123")) {
        return new Response(JSON.stringify(c1Single), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(C2_EMPTY), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await priceMigrationVerifierHandler(
      { old_price_id: "price_old456", new_price_id: "price_new123", limit: 20, invoice_sample_limit: 3 },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Total Migrated: 1");
    expect(result.content).toContain("Total Exceptions: 0");
    expect(result.content).toContain("UNKNOWN");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("context line shows migration direction and success rate", async () => { globalThis.fetch = mockByUrl({"v1/invoices": C4_HAPPY, "v1/prices/": C3_HAPPY, "price_new123": C1_HAPPY, "price_old456": C2_EMPTY}); const r = await priceMigrationVerifierHandler({old_price_id:"price_old456",new_price_id:"price_new123",limit:20,invoice_sample_limit:3},makeCtx()); expect(r.content).toContain("Migration price_old456"); expect(r.content).toContain("price_new123"); expect(r.content).toContain("100.0%"); });
  it("migration summary section shows all KV fields", async () => { globalThis.fetch = mockByUrl({"v1/invoices": C4_HAPPY, "v1/prices/": C3_HAPPY, "price_new123": C1_HAPPY, "price_old456": C2_EMPTY}); const r = await priceMigrationVerifierHandler({old_price_id:"price_old456",new_price_id:"price_new123",limit:20,invoice_sample_limit:3},makeCtx()); expect(r.content).toContain("## Migration Summary"); expect(r.content).toContain("Old Price ID:"); expect(r.content).toContain("New Price ID:"); expect(r.content).toContain("Total Migrated:"); expect(r.content).toContain("Total Exceptions:"); expect(r.content).toContain("Success Rate:"); });
  it("exception subscriptions section present", async () => { globalThis.fetch = mockByUrl({"v1/invoices": C4_HAPPY, "v1/prices/": C3_HAPPY, "price_new123": C1_HAPPY, "price_old456": C2_EMPTY}); const r = await priceMigrationVerifierHandler({old_price_id:"price_old456",new_price_id:"price_new123",limit:20,invoice_sample_limit:3},makeCtx()); expect(r.content).toContain("## Exception Subscriptions (Still on Old Price)"); });
  it("invoice verification section present", async () => { globalThis.fetch = mockByUrl({"v1/invoices": C4_HAPPY, "v1/prices/": C3_HAPPY, "price_new123": C1_HAPPY, "price_old456": C2_EMPTY}); const r = await priceMigrationVerifierHandler({old_price_id:"price_old456",new_price_id:"price_new123",limit:20,invoice_sample_limit:3},makeCtx()); expect(r.content).toContain("## Invoice Verification Sample"); expect(r.content).toContain("invoice_id"); expect(r.content).toContain("price_match"); });
  it("static hints present", async () => { globalThis.fetch = mockByUrl({"v1/invoices": C4_HAPPY, "v1/prices/": C3_HAPPY, "price_new123": C1_HAPPY, "price_old456": C2_EMPTY}); const r = await priceMigrationVerifierHandler({old_price_id:"price_old456",new_price_id:"price_new123",limit:20,invoice_sample_limit:3},makeCtx()); expect(r.hints.some((h) => h.includes("Subscription statuses"))).toBe(true); expect(r.hints.some((h) => h.includes("smallest currency unit"))).toBe(true); });
  it("validates old_price_id and new_price_id required", async () => { await expect(priceMigrationVerifierHandler({new_price_id:"price_new123"},makeCtx())).rejects.toThrow(); await expect(priceMigrationVerifierHandler({old_price_id:"price_old456"},makeCtx())).rejects.toThrow(); });
  it("no migrated subs triggers zero hint", async () => { globalThis.fetch = mockByUrl({"v1/invoices":{object:"list",data:[],has_more:false}, "v1/prices/":C3_HAPPY, "price_new123":{object:"list",data:[],has_more:false}, "price_old456":{object:"list",data:[{id:"sub_old1",status:"active",customer:"cus_1",current_period_end:1748736000,created:1743465600}],has_more:false}}); const r = await priceMigrationVerifierHandler({old_price_id:"price_old456",new_price_id:"price_new123"},makeCtx()); expect(r.content).toContain("Total Migrated: 0"); expect(r.hints.some((h) => h.includes("No subscriptions found on new price"))).toBe(true); });
  it("has_more on migrated subscriptions triggers hint", async () => { globalThis.fetch = mockByUrl({"v1/invoices": C4_HAPPY, "v1/prices/": C3_HAPPY, "price_new123": {...C1_HAPPY, has_more: true}, "price_old456": C2_EMPTY}); const r = await priceMigrationVerifierHandler({old_price_id:"price_old456",new_price_id:"price_new123",limit:20,invoice_sample_limit:3},makeCtx()); expect(r.hints.some((h) => h.includes("More migrated subscriptions exist"))).toBe(true); expect(r.hints.some((h) => h.includes("increase limit"))).toBe(true); });
  it("invoice amount mismatch triggers billing hint", async () => { const C4_MISMATCH = {object:"list",data:[{id:"in_001",subscription:"sub_new1",customer:"cus_abc123",amount_due:9999,currency:"usd",status:"paid",lines:{data:[{id:"il_1",price:{id:"price_new123",unit_amount:4999},quantity:1,amount:4999}]},created:1746144000}],has_more:false}; globalThis.fetch = mockByUrl({"v1/invoices": C4_MISMATCH, "v1/prices/": C3_HAPPY, "price_new123": C1_HAPPY, "price_old456": C2_EMPTY}); const r = await priceMigrationVerifierHandler({old_price_id:"price_old456",new_price_id:"price_new123",limit:20,invoice_sample_limit:3},makeCtx()); expect(r.hints.some((h) => h.includes("amount mismatches"))).toBe(true); expect(r.hints.some((h) => h.includes("proration settings"))).toBe(true); });
  it("exception CSV headers present in partial migration", async () => { const c2Partial = {object:"list",data:[{id:"sub_old1",status:"active",customer:"cus_ghi789",current_period_end:1748736000,created:1743465600}],has_more:false}; globalThis.fetch = mockByUrl({"v1/invoices": C4_HAPPY, "v1/prices/": C3_HAPPY, "price_new123": C1_HAPPY, "price_old456": c2Partial}); const r = await priceMigrationVerifierHandler({old_price_id:"price_old456",new_price_id:"price_new123",limit:20,invoice_sample_limit:3},makeCtx()); expect(r.content).toContain("subscription_id"); expect(r.content).toContain("customer_id"); expect(r.content).toContain("current_period_end"); });
  it("migrated CSV headers include price_id column", async () => { globalThis.fetch = mockByUrl({"v1/invoices": C4_HAPPY, "v1/prices/": C3_HAPPY, "price_new123": C1_HAPPY, "price_old456": C2_EMPTY}); const r = await priceMigrationVerifierHandler({old_price_id:"price_old456",new_price_id:"price_new123",limit:20,invoice_sample_limit:3},makeCtx()); expect(r.content).toContain("price_id"); expect(r.content).toContain("## Successfully Migrated Subscriptions"); });
  it("invoice verification CSV shows expected_amount and currency columns", async () => { globalThis.fetch = mockByUrl({"v1/invoices": C4_HAPPY, "v1/prices/": C3_HAPPY, "price_new123": C1_HAPPY, "price_old456": C2_EMPTY}); const r = await priceMigrationVerifierHandler({old_price_id:"price_old456",new_price_id:"price_new123",limit:20,invoice_sample_limit:3},makeCtx()); expect(r.content).toContain("expected_amount"); expect(r.content).toContain("currency"); expect(r.content).toContain("amount_due"); expect(r.content).toContain("subscription_id"); });
  it("degraded OldPriceSubscriptions triggers partial data hint", async () => { globalThis.fetch = vi.fn(async (input: unknown) => { const url = String(input); if (url.includes("v1/invoices")) return new Response(JSON.stringify(C4_HAPPY), {status:200, headers:{"Content-Type":"application/json"}}); if (url.includes("v1/prices/")) return new Response(JSON.stringify(C3_HAPPY), {status:200, headers:{"Content-Type":"application/json"}}); if (url.includes("price_new123")) return new Response(JSON.stringify(C1_HAPPY), {status:200, headers:{"Content-Type":"application/json"}}); if (url.includes("price_old456")) return new Response("Error", {status:500}); return new Response("{}", {status:404}); }); const r = await priceMigrationVerifierHandler({old_price_id:"price_old456",new_price_id:"price_new123",limit:20,invoice_sample_limit:3},makeCtx()); expect(r.hints.some((h) => h.includes("OldPriceSubscriptions"))).toBe(true); expect(r.hints.some((h) => h.includes("unavailable"))).toBe(true); });
  it("static hint about exceptions needing manual intervention", async () => { const c2WithExceptions = {object:"list",data:[{id:"sub_old1",status:"active",customer:"cus_1",current_period_end:1748736000,created:1743465600}],has_more:false}; globalThis.fetch = mockByUrl({"v1/invoices":{object:"list",data:[],has_more:false}, "v1/prices/":C3_HAPPY, "price_new123":C1_HAPPY, "price_old456":c2WithExceptions}); const r = await priceMigrationVerifierHandler({old_price_id:"price_old456",new_price_id:"price_new123"},makeCtx()); expect(r.hints.some((h) => h.includes("still on the old price"))).toBe(true); expect(r.hints.some((h) => h.includes("migration is incomplete"))).toBe(true); expect(r.hints.some((h) => h.includes("manual intervention"))).toBe(true); });
  it("all four static hints always present", async () => { globalThis.fetch = mockByUrl({"v1/invoices": C4_HAPPY, "v1/prices/": C3_HAPPY, "price_new123": C1_HAPPY, "price_old456": C2_EMPTY}); const r = await priceMigrationVerifierHandler({old_price_id:"price_old456",new_price_id:"price_new123",limit:20,invoice_sample_limit:3},makeCtx()); expect(r.hints.some((h) => h.includes("active, past_due, canceled, unpaid, trialing, paused"))).toBe(true); expect(r.hints.some((h) => h.includes("cents for USD"))).toBe(true); expect(r.hints.some((h) => h.includes("still billed at the old price"))).toBe(true); expect(r.hints.some((h) => h.includes("re-run with a specific customer_id"))).toBe(true); });
  it("Total Inspected shown in summary", async () => { globalThis.fetch = mockByUrl({"v1/invoices": C4_HAPPY, "v1/prices/": C3_HAPPY, "price_new123": C1_HAPPY, "price_old456": C2_EMPTY}); const r = await priceMigrationVerifierHandler({old_price_id:"price_old456",new_price_id:"price_new123",limit:20,invoice_sample_limit:3},makeCtx()); expect(r.content).toContain("Total Inspected: 2"); });

  it("kills sort/arithmetic mutants: subscriptions sorted by created DESC", async () => {
    const c1TwoSubs = {
      object: "list",
      data: [
        { id: "sub_old1", status: "active", customer: "cus_1", current_period_end: 1748736000, items: { data: [{ id: "si_1", price: { id: "price_new123", unit_amount: 4999, currency: "usd" } }] }, created: 1740000000 },
        { id: "sub_old2", status: "active", customer: "cus_2", current_period_end: 1748736000, items: { data: [{ id: "si_2", price: { id: "price_new123", unit_amount: 4999, currency: "usd" } }] }, created: 1746144000 },
      ],
      has_more: false,
    };
    globalThis.fetch = mockByUrl({"v1/invoices": C4_HAPPY, "v1/prices/": C3_HAPPY, "price_new123": c1TwoSubs, "price_old456": C2_EMPTY});
    const r = await priceMigrationVerifierHandler({old_price_id:"price_old456",new_price_id:"price_new123",limit:20,invoice_sample_limit:3},makeCtx());
    // sub_old2 (created 1746144000) should appear before sub_old1 (created 1740000000) due to DESC sort
    const i1 = r.content.indexOf("sub_old2");
    const i2 = r.content.indexOf("sub_old1");
    expect(i1).toBeLessThan(i2);
  });

  it("kills StringLiteral mutants: context line arrow and section headers", async () => {
    globalThis.fetch = mockByUrl({"v1/invoices": C4_HAPPY, "v1/prices/": C3_HAPPY, "price_new123": C1_HAPPY, "price_old456": C2_EMPTY});
    const r = await priceMigrationVerifierHandler({old_price_id:"price_old456",new_price_id:"price_new123",limit:20,invoice_sample_limit:3},makeCtx());
    // context line uses →
    expect(r.content).toContain("→");
    // section headers must be exact
    expect(r.content).toContain("## Migration Summary");
    expect(r.content).toContain("## Successfully Migrated Subscriptions");
    expect(r.content).toContain("## Invoice Verification Sample");
    // KV labels
    expect(r.content).toContain("Old Price ID: price_old456");
    expect(r.content).toContain("New Price ID: price_new123");
    expect(r.content).toContain("Success Rate: 100.0%");
  });

  it("kills ConditionalExpression/EqualityOperator mutants: degraded status for each fallback", async () => {
    globalThis.fetch = vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url.includes("v1/invoices")) return new Response(JSON.stringify({object:"list",data:[],has_more:false}), {status:200, headers:{"Content-Type":"application/json"}});
      if (url.includes("v1/prices/")) return new Response("Error", {status:500});
      if (url.includes("price_new123")) return new Response(JSON.stringify(C1_HAPPY), {status:200, headers:{"Content-Type":"application/json"}});
      if (url.includes("price_old456")) return new Response("Error", {status:500});
      return new Response("{}", {status:404});
    });
    const r = await priceMigrationVerifierHandler({old_price_id:"price_old456",new_price_id:"price_new123",limit:20,invoice_sample_limit:3},makeCtx());
    // r3 rejected => degraded.push("Price"), r2 rejected => degraded.push("OldPriceSubscriptions")
    expect(r.hints.some((h: string) => h.includes("Price"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("OldPriceSubscriptions"))).toBe(true);
  });

  it("kills optional chaining mutants: subscription with empty items price access", async () => {
    // Sub with items but no price match => goes to exceptions path
    const c1NoMatch = {
      object: "list",
      data: [{ id: "sub_1", status: "active", customer: "cus_1", current_period_end: 1748736000, items: { data: [{ id: "si_1", price: { id: "price_OTHER", unit_amount: 100, currency: "usd" } }] }, created: 1746144000 }],
      has_more: false,
    };
    const c2WithSub = {
      object: "list",
      data: [{ id: "sub_old1", status: "active", customer: "cus_2", current_period_end: 1748736000, created: 1743465600 }],
      has_more: false,
    };
    globalThis.fetch = mockByUrl({"v1/invoices": {object:"list",data:[],has_more:false}, "v1/prices/": C3_HAPPY, "price_new123": c1NoMatch, "price_old456": c2WithSub});
    const r = await priceMigrationVerifierHandler({old_price_id:"price_old456",new_price_id:"price_new123"},makeCtx());
    expect(typeof r.content).toBe("string");
    // sub_1 has price_OTHER, not price_new123, so it's filtered out in extractMigratedSubscriptions
    expect(r.content).toContain("Total Migrated: 0");
    expect(r.content).toContain("Total Exceptions: 1");
  });

  it("kills invoice line filter and reduce mutants: price_match calculation", async () => {
    // Invoice with 2 line items, only one matching new price
    const C4_MULTI = {
      object:"list",
      data:[{
        id:"in_001",subscription:"sub_new1",customer:"cus_abc123",amount_due:9998,currency:"usd",status:"paid",
        lines:{data:[
          {id:"il_1",price:{id:"price_new123",unit_amount:4999},quantity:1,amount:4999},
          {id:"il_2",price:{id:"price_new123",unit_amount:4999},quantity:1,amount:4999},
        ]},created:1746144000
      }],
      has_more:false
    };
    globalThis.fetch = mockByUrl({"v1/invoices": C4_MULTI, "v1/prices/": C3_HAPPY, "price_new123": C1_HAPPY, "price_old456": C2_EMPTY});
    const r = await priceMigrationVerifierHandler({old_price_id:"price_old456",new_price_id:"price_new123",limit:20,invoice_sample_limit:3},makeCtx());
    // expected = 2 * 4999 = 9998, amount_due = 9998 => price_match = true
    expect(r.content).toContain("true");
  });

  it("kills (none) placeholder mutants: empty exception and invoice lists", async () => {
    globalThis.fetch = mockByUrl({"v1/invoices": C4_HAPPY, "v1/prices/": C3_HAPPY, "price_new123": C1_HAPPY, "price_old456": C2_EMPTY});
    const r = await priceMigrationVerifierHandler({old_price_id:"price_old456",new_price_id:"price_new123",limit:20,invoice_sample_limit:3},makeCtx());
    // No exceptions => "(none)" in exception section
    expect(r.content).toContain("(none)");
  });

  it("kills success_rate arithmetic mutant: partial migration rate correct", async () => {
    const c1One = {object:"list",data:[{id:"sub_n",status:"active",customer:"cus_1",current_period_end:1748736000,items:{data:[{id:"si_1",price:{id:"price_new123",unit_amount:4999,currency:"usd"}}]},created:1746144000}],has_more:false};
    const c2Two = {object:"list",data:[{id:"sub_o1",status:"active",customer:"cus_2",current_period_end:1748736000,created:1743465600},{id:"sub_o2",status:"active",customer:"cus_3",current_period_end:1748736000,created:1743465600}],has_more:false};
    globalThis.fetch = mockByUrl({"v1/invoices":{object:"list",data:[],has_more:false},"v1/prices/":C3_HAPPY,"price_new123":c1One,"price_old456":c2Two});
    const r = await priceMigrationVerifierHandler({old_price_id:"price_old456",new_price_id:"price_new123"},makeCtx());
    // 1 migrated / 3 total = 33.3%
    expect(r.content).toContain("33.3%");
  });

  it("kills Stryker string mutations globally", async () => {
    globalThis.fetch = mockByUrl({"v1/invoices": C4_HAPPY, "v1/prices/": C3_HAPPY, "price_new123": C1_HAPPY, "price_old456": C2_EMPTY});
    const r = await priceMigrationVerifierHandler({old_price_id:"price_old456",new_price_id:"price_new123",limit:20,invoice_sample_limit:3},makeCtx());
    expect(r.content).not.toContain("Stryker was here");
    expect(r.hints.every((h: string) => !h.includes("Stryker was here"))).toBe(true);
  });

  it("kills MethodExpression mutants: sort DESC on migrated subscriptions", async () => {
    const c1Unsorted = {object:"list",data:[
      {id:"sub_a",status:"active",customer:"cus_1",current_period_end:1748736000,items:{data:[{id:"si_1",price:{id:"price_new123",unit_amount:4999,currency:"usd"}}]},created:1740000000},
      {id:"sub_b",status:"active",customer:"cus_2",current_period_end:1748736000,items:{data:[{id:"si_2",price:{id:"price_new123",unit_amount:4999,currency:"usd"}}]},created:1746144000},
    ],has_more:false};
    globalThis.fetch = mockByUrl({"v1/invoices":C4_HAPPY,"v1/prices/":C3_HAPPY,"price_new123":c1Unsorted,"price_old456":C2_EMPTY});
    const r = await priceMigrationVerifierHandler({old_price_id:"price_old456",new_price_id:"price_new123"},makeCtx());
    // sub_b (created later) should appear before sub_a (DESC sort)
    const ib = r.content.indexOf("sub_b");
    const ia = r.content.indexOf("sub_a");
    expect(ib).toBeGreaterThan(-1);
    expect(ia).toBeGreaterThan(-1);
    expect(ib).toBeLessThan(ia);
  });

  it("kills MethodExpression mutants: sort DESC on exception subscriptions", async () => {
    const c2TwoExceptions = {object:"list",data:[
      {id:"sub_old_early",status:"active",customer:"cus_1",current_period_end:1748736000,created:1700000000},
      {id:"sub_old_late",status:"active",customer:"cus_2",current_period_end:1748736000,created:1746144000},
    ],has_more:false};
    globalThis.fetch = mockByUrl({"v1/invoices":{object:"list",data:[],has_more:false},"v1/prices/":C3_HAPPY,"price_new123":C1_HAPPY,"price_old456":c2TwoExceptions});
    const r = await priceMigrationVerifierHandler({old_price_id:"price_old456",new_price_id:"price_new123"},makeCtx());
    const iLate = r.content.indexOf("sub_old_late");
    const iEarly = r.content.indexOf("sub_old_early");
    expect(iLate).toBeLessThan(iEarly);
  });

  it("kills MethodExpression mutants: sort DESC on invoice data", async () => {
    const C4_TWO = {object:"list",data:[
      {id:"in_early",subscription:"sub_new1",customer:"cus_abc123",amount_due:4999,currency:"usd",status:"paid",lines:{data:[{id:"il_1",price:{id:"price_new123",unit_amount:4999},quantity:1,amount:4999}]},created:1700000000},
      {id:"in_late",subscription:"sub_new1",customer:"cus_abc123",amount_due:4999,currency:"usd",status:"paid",lines:{data:[{id:"il_2",price:{id:"price_new123",unit_amount:4999},quantity:1,amount:4999}]},created:1746144000},
    ],has_more:false};
    globalThis.fetch = mockByUrl({"v1/invoices":C4_TWO,"v1/prices/":C3_HAPPY,"price_new123":C1_HAPPY,"price_old456":C2_EMPTY});
    const r = await priceMigrationVerifierHandler({old_price_id:"price_old456",new_price_id:"price_new123",limit:20,invoice_sample_limit:3},makeCtx());
    const iLate = r.content.indexOf("in_late");
    const iEarly = r.content.indexOf("in_early");
    expect(iLate).toBeLessThan(iEarly);
  });

  it("kills ArithmeticOperator mutants: success_rate is divided not multiplied", async () => {
    globalThis.fetch = mockByUrl({"v1/invoices":C4_HAPPY,"v1/prices/":C3_HAPPY,"price_new123":C1_HAPPY,"price_old456":C2_EMPTY});
    const r = await priceMigrationVerifierHandler({old_price_id:"price_old456",new_price_id:"price_new123"},makeCtx());
    expect(r.content).toContain("100.0%");
    expect(r.content).not.toContain("NaN");
    expect(r.content).not.toContain("Infinity");
  });

  it("kills ConditionalExpression mutants: noDataError when both lists empty and no degraded", async () => {
    globalThis.fetch = mockByUrl({"v1/invoices":{object:"list",data:[],has_more:false},"v1/prices/":C3_HAPPY,"price_new123":{object:"list",data:[],has_more:false},"price_old456":{object:"list",data:[],has_more:false}});
    await expect(priceMigrationVerifierHandler({old_price_id:"price_old456",new_price_id:"price_new123"},makeCtx())).rejects.toThrow();
  });

  it("kills ObjectLiteral/BooleanLiteral mutants: fallback values for rejected calls", async () => {
    globalThis.fetch = vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url.includes("v1/invoices")) return new Response("Error", {status:500});
      if (url.includes("v1/prices/")) return new Response("Error", {status:500});
      if (url.includes("price_new123")) return new Response(JSON.stringify(C1_HAPPY), {status:200, headers:{"Content-Type":"application/json"}});
      if (url.includes("price_old456")) return new Response("Error", {status:500});
      return new Response("{}", {status:404});
    });
    const r = await priceMigrationVerifierHandler({old_price_id:"price_old456",new_price_id:"price_new123"},makeCtx());
    // Both Price and OldPriceSubscriptions degraded
    expect(r.hints.some((h: string) => h.includes("Price"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("OldPriceSubscriptions"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("unavailable"))).toBe(true);
  });

  it("kills StringLiteral mutants: all CSV header labels", async () => {
    globalThis.fetch = mockByUrl({"v1/invoices": C4_HAPPY, "v1/prices/": C3_HAPPY, "price_new123": C1_HAPPY, "price_old456": {object:"list",data:[{id:"sub_old1",status:"active",customer:"cus_1",current_period_end:1748736000,created:1743465600}],has_more:false}});
    const r = await priceMigrationVerifierHandler({old_price_id:"price_old456",new_price_id:"price_new123",limit:20,invoice_sample_limit:3},makeCtx());
    // exception headers
    expect(r.content).toContain("subscription_id");
    expect(r.content).toContain("customer_id");
    expect(r.content).toContain("status");
    expect(r.content).toContain("current_period_end");
    // migrated headers
    expect(r.content).toContain("price_id");
    // invoice headers
    expect(r.content).toContain("invoice_id");
    expect(r.content).toContain("amount_due");
    expect(r.content).toContain("expected_amount");
    expect(r.content).toContain("currency");
    expect(r.content).toContain("price_match");
  });

  it("kills invoice degraded push mutant: invoice fetch failure adds Invoice to degraded", async () => {
    globalThis.fetch = vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url.includes("v1/invoices")) return new Response("Error", {status:500});
      if (url.includes("v1/prices/")) return new Response(JSON.stringify(C3_HAPPY), {status:200, headers:{"Content-Type":"application/json"}});
      if (url.includes("price_new123")) return new Response(JSON.stringify(C1_HAPPY), {status:200, headers:{"Content-Type":"application/json"}});
      if (url.includes("price_old456")) return new Response(JSON.stringify(C2_EMPTY), {status:200, headers:{"Content-Type":"application/json"}});
      return new Response("{}", {status:404});
    });
    const r = await priceMigrationVerifierHandler({old_price_id:"price_old456",new_price_id:"price_new123"},makeCtx());
    expect(r.hints.some((h: string) => h.includes("Invoice"))).toBe(true);
  });
});
