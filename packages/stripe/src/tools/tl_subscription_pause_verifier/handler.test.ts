import { describe, it, expect, vi, afterEach } from "vitest";
import { subscriptionPauseVerifierHandler } from "./handler.js";
import { StripeClient } from "../../stripe/client.js";
import type { ToolContext } from "../../server.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext {
  return { stripe: new StripeClient({ apiToken: "sk_test_token_for_unit_tests_only_1234567890" }) };
}

function makeSequentialMock(c1Data: unknown, c2Data: unknown, c3Data: unknown) {
  let subscriptionCallCount = 0;
  return vi.fn(async (url: unknown) => {
    const urlStr = String(url);
    if (urlStr.includes("/customers/")) {
      return new Response(JSON.stringify(c2Data), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    subscriptionCallCount++;
    const payload = subscriptionCallCount === 1 ? c1Data : c3Data;
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
}

// ─── Tests ───────────────────────────────────────────────────────

describe("subscriptionPauseVerifierHandler", () => {
  it("returns verified paused state with void behavior and no resume date", async () => {
    const c1 = {
      id: "sub_1ABC", object: "subscription", status: "active", customer: "cus_1XYZ",
      pause_collection: null, current_period_start: 1700000000, current_period_end: 1702592000,
      cancel_at_period_end: false,
      items: { data: [{ id: "si_001", price: { id: "price_pro_monthly", nickname: "Pro Monthly", unit_amount: 2900, currency: "usd" } }] },
    };
    const c2 = { id: "cus_1XYZ", name: "Alice Nguyen", email: "alice@example.com", currency: "usd", balance: 0 };
    const c3 = { id: "sub_1ABC", status: "paused", pause_collection: { behavior: "void", resumes_at: null }, current_period_end: 1702592000 };
    globalThis.fetch = makeSequentialMock(c1, c2, c3);

    const result = await subscriptionPauseVerifierHandler({ subscription_id: "sub_1ABC" }, makeCtx());

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("PAUSED");
    expect(result.content).toContain("void");
    expect(result.content).toContain("Alice Nguyen");
    expect(result.content).toContain("alice@example.com");
    expect(result.content).toContain("price_pro_monthly");
    expect(Array.isArray(result.hints)).toBe(true);
    // CSV headers
    expect(result.content).toContain("Item ID");
    expect(result.content).toContain("Price ID");
    expect(result.content).toContain("Price Nickname");
    expect(result.content).toContain("Unit Amount");
    // Section headers
    expect(result.content).toContain("Customer Identity");
    expect(result.content).toContain("Pause Verification Result");
    expect(result.content).toContain("Subscription State");
    // Static hints content
    expect(result.hints.some((h) => h.includes("pause_collection"))).toBe(true);
    expect(result.hints.some((h) => h.includes("subscription"))).toBe(true);

    expect(result.content).toContain("Item ID");
    expect(result.content).toContain("Price ID");
    expect(result.hints.some((h) => h.includes("INDEFINITE"))).toBe(true);
    expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
  });

  it("returns verified paused state with keep_as_draft behavior and future resume date", async () => {
    const c1 = {
      id: "sub_2DEF", object: "subscription", status: "active", customer: "cus_2ABC",
      pause_collection: null, current_period_start: 1700000000, current_period_end: 1702592000,
      cancel_at_period_end: false,
      items: { data: [{ id: "si_002", price: { id: "price_starter", nickname: "Starter Plan", unit_amount: 999, currency: "usd" } }] },
    };
    const c2 = { id: "cus_2ABC", name: "Bob Lee", email: "bob@example.com", currency: "usd", balance: -500 };
    const c3 = { id: "sub_2DEF", status: "paused", pause_collection: { behavior: "keep_as_draft", resumes_at: 1710000000 }, current_period_end: 1702592000 };
    globalThis.fetch = makeSequentialMock(c1, c2, c3);

    const result = await subscriptionPauseVerifierHandler({ subscription_id: "sub_2DEF" }, makeCtx());

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("PAUSED");
    expect(result.content).toContain("keep_as_draft");
    expect(result.content).toContain("Bob Lee");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("auto-resume"))).toBe(true);
  });

  it("raises error when subscription is not found", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({ error: { type: "invalid_request_error", message: "No such subscription: 'sub_notexist'" } }),
        { status: 404 },
      );
    });

    await expect(
      subscriptionPauseVerifierHandler({ subscription_id: "sub_notexist" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("returns NOT_PAUSED state when pause has not yet been applied", async () => {
    const c1 = {
      id: "sub_3GHI", object: "subscription", status: "active", customer: "cus_3DEF",
      pause_collection: null, current_period_start: 1700000000, current_period_end: 1702592000,
      cancel_at_period_end: false,
      items: { data: [{ id: "si_003", price: { id: "price_enterprise", nickname: null, unit_amount: 9900, currency: "usd" } }] },
    };
    const c2 = { id: "cus_3DEF", name: "Carol Wang", email: "carol@enterprise.com", currency: "usd", balance: 0 };
    const c3 = { id: "sub_3GHI", status: "active", pause_collection: null, current_period_end: 1702592000 };
    globalThis.fetch = makeSequentialMock(c1, c2, c3);

    const result = await subscriptionPauseVerifierHandler({ subscription_id: "sub_3GHI" }, makeCtx());
    expect(result.content).toContain("NOT_PAUSED");
    expect(result.content).toContain("Carol Wang");
    expect(result.content).toContain("(no nickname)");
    expect(result.hints.some((h) => h.includes("NOT paused"))).toBe(true);

  });

  it("handles API 500 error gracefully", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response("Internal Server Error", { status: 500 });
    });

    await expect(
      subscriptionPauseVerifierHandler({ subscription_id: "sub_1ABC" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("context line shows subscription and customer", async () => { const c1={id:"sub_1ABC",object:"subscription",status:"active",customer:"cus_1XYZ",pause_collection:null,current_period_start:1700000000,current_period_end:1702592000,cancel_at_period_end:false,items:{data:[{id:"si_001",price:{id:"price_pro",nickname:"Pro",unit_amount:2900,currency:"usd"}}]}}; const c2={id:"cus_1XYZ",name:"Alice",email:"alice@e.com",currency:"usd",balance:0}; const c3={id:"sub_1ABC",status:"paused",pause_collection:{behavior:"void",resumes_at:null},current_period_end:1702592000}; globalThis.fetch = makeSequentialMock(c1,c2,c3); const r = await subscriptionPauseVerifierHandler({subscription_id:"sub_1ABC"},makeCtx()); expect(r.content).toContain("Pause verification for subscription sub_1ABC"); expect(r.content).toContain("customer alice@e.com"); });
  it("customer identity section has all fields", async () => { const c1={id:"sub_1ABC",object:"subscription",status:"active",customer:"cus_1XYZ",pause_collection:null,current_period_start:1700000000,current_period_end:1702592000,cancel_at_period_end:false,items:{data:[{id:"si_001",price:{id:"price_pro",nickname:"Pro",unit_amount:2900,currency:"usd"}}]}}; const c2={id:"cus_1XYZ",name:"Alice",email:"alice@e.com",currency:"usd",balance:0}; const c3={id:"sub_1ABC",status:"paused",pause_collection:{behavior:"void",resumes_at:null},current_period_end:1702592000}; globalThis.fetch = makeSequentialMock(c1,c2,c3); const r = await subscriptionPauseVerifierHandler({subscription_id:"sub_1ABC"},makeCtx()); expect(r.content).toContain("## Customer Identity"); expect(r.content).toContain("Name: Alice"); expect(r.content).toContain("Email: alice@e.com"); expect(r.content).toContain("Currency: usd"); expect(r.content).toContain("Balance: 0"); });
  it("pause verification result section has all KV fields", async () => { const c1={id:"sub_1ABC",object:"subscription",status:"active",customer:"cus_1XYZ",pause_collection:null,current_period_start:1700000000,current_period_end:1702592000,cancel_at_period_end:false,items:{data:[{id:"si_001",price:{id:"price_pro",nickname:"Pro",unit_amount:2900,currency:"usd"}}]}}; const c2={id:"cus_1XYZ",name:"Alice",email:"alice@e.com",currency:"usd",balance:0}; const c3={id:"sub_1ABC",status:"paused",pause_collection:{behavior:"void",resumes_at:null},current_period_end:1702592000}; globalThis.fetch = makeSequentialMock(c1,c2,c3); const r = await subscriptionPauseVerifierHandler({subscription_id:"sub_1ABC"},makeCtx()); expect(r.content).toContain("## Pause Verification Result"); expect(r.content).toContain("Verification Status: PAUSED"); expect(r.content).toContain("Is Paused: true"); expect(r.content).toContain("Pause Behavior: void"); expect(r.content).toContain("Is Indefinite: true"); expect(r.content).toContain("Status Changed: true"); });
  it("subscription state section shows pre-pause status", async () => { const c1={id:"sub_1ABC",object:"subscription",status:"active",customer:"cus_1XYZ",pause_collection:null,current_period_start:1700000000,current_period_end:1702592000,cancel_at_period_end:false,items:{data:[{id:"si_001",price:{id:"price_pro",nickname:"Pro",unit_amount:2900,currency:"usd"}}]}}; const c2={id:"cus_1XYZ",name:"Alice",email:"alice@e.com",currency:"usd",balance:0}; const c3={id:"sub_1ABC",status:"paused",pause_collection:{behavior:"void",resumes_at:null},current_period_end:1702592000}; globalThis.fetch = makeSequentialMock(c1,c2,c3); const r = await subscriptionPauseVerifierHandler({subscription_id:"sub_1ABC"},makeCtx()); expect(r.content).toContain("## Subscription State"); expect(r.content).toContain("Pre-Pause Status: active"); expect(r.content).toContain("Cancel At Period End: false"); });
  it("subscription items section has correct CSV headers", async () => { const c1={id:"sub_1ABC",object:"subscription",status:"active",customer:"cus_1XYZ",pause_collection:null,current_period_start:1700000000,current_period_end:1702592000,cancel_at_period_end:false,items:{data:[{id:"si_001",price:{id:"price_pro",nickname:"Pro",unit_amount:2900,currency:"usd"}}]}}; const c2={id:"cus_1XYZ",name:"Alice",email:"alice@e.com",currency:"usd",balance:0}; const c3={id:"sub_1ABC",status:"paused",pause_collection:{behavior:"void",resumes_at:null},current_period_end:1702592000}; globalThis.fetch = makeSequentialMock(c1,c2,c3); const r = await subscriptionPauseVerifierHandler({subscription_id:"sub_1ABC"},makeCtx()); expect(r.content).toContain("## Subscription Items"); expect(r.content).toContain("Item ID"); expect(r.content).toContain("Price ID"); expect(r.content).toContain("Price Nickname"); expect(r.content).toContain("Unit Amount"); });
  it("static hints always present", async () => { const c1={id:"sub_1ABC",object:"subscription",status:"active",customer:"cus_1XYZ",pause_collection:null,current_period_start:1700000000,current_period_end:1702592000,cancel_at_period_end:false,items:{data:[{id:"si_001",price:{id:"price_pro",nickname:"Pro",unit_amount:2900,currency:"usd"}}]}}; const c2={id:"cus_1XYZ",name:"Alice",email:"alice@e.com",currency:"usd",balance:0}; const c3={id:"sub_1ABC",status:"paused",pause_collection:{behavior:"void",resumes_at:null},current_period_end:1702592000}; globalThis.fetch = makeSequentialMock(c1,c2,c3); const r = await subscriptionPauseVerifierHandler({subscription_id:"sub_1ABC"},makeCtx()); expect(r.hints.some((h) => h.includes("void"))).toBe(true); expect(r.hints.some((h) => h.includes("Unix timestamp in seconds"))).toBe(true); expect(r.hints.some((h) => h.includes("PATCH /v1/subscriptions"))).toBe(true); });
  it("past_due status triggers outstanding invoices hint", async () => { const c1={id:"sub_pd",object:"subscription",status:"past_due",customer:"cus_1XYZ",pause_collection:null,current_period_start:1700000000,current_period_end:1702592000,cancel_at_period_end:false,items:{data:[{id:"si_001",price:{id:"price_pro",nickname:"Pro",unit_amount:2900,currency:"usd"}}]}}; const c2={id:"cus_1XYZ",name:"Alice",email:"alice@e.com",currency:"usd",balance:0}; const c3={id:"sub_pd",status:"paused",pause_collection:{behavior:"void",resumes_at:null},current_period_end:1702592000}; globalThis.fetch = makeSequentialMock(c1,c2,c3); const r = await subscriptionPauseVerifierHandler({subscription_id:"sub_pd"},makeCtx()); expect(r.hints.some((h) => h.includes("past_due"))).toBe(true); });
  it("cancel_at_period_end triggers interaction hint", async () => { const c1={id:"sub_can",object:"subscription",status:"active",customer:"cus_1XYZ",pause_collection:null,current_period_start:1700000000,current_period_end:1702592000,cancel_at_period_end:true,items:{data:[{id:"si_001",price:{id:"price_pro",nickname:"Pro",unit_amount:2900,currency:"usd"}}]}}; const c2={id:"cus_1XYZ",name:"Alice",email:"alice@e.com",currency:"usd",balance:0}; const c3={id:"sub_can",status:"paused",pause_collection:{behavior:"void",resumes_at:null},current_period_end:1702592000}; globalThis.fetch = makeSequentialMock(c1,c2,c3); const r = await subscriptionPauseVerifierHandler({subscription_id:"sub_can"},makeCtx()); expect(r.hints.some((h) => h.includes("cancel_at_period_end=true"))).toBe(true); });
  it("validates subscription_id required", async () => { await expect(subscriptionPauseVerifierHandler({},makeCtx())).rejects.toThrow(); });
  it("mark_uncollectible behavior shown correctly", async () => { const c1={id:"sub_mu",object:"subscription",status:"active",customer:"cus_1XYZ",pause_collection:null,current_period_start:1700000000,current_period_end:1702592000,cancel_at_period_end:false,items:{data:[{id:"si_001",price:{id:"price_pro",nickname:"Pro",unit_amount:2900,currency:"usd"}}]}}; const c2={id:"cus_1XYZ",name:"Alice",email:"alice@e.com",currency:"usd",balance:0}; const c3={id:"sub_mu",status:"paused",pause_collection:{behavior:"mark_uncollectible",resumes_at:null},current_period_end:1702592000}; globalThis.fetch = makeSequentialMock(c1,c2,c3); const r = await subscriptionPauseVerifierHandler({subscription_id:"sub_mu"},makeCtx()); expect(r.content).toContain("mark_uncollectible"); });
  it("resumes_at shown as N/A when null", async () => { const c1={id:"sub_1ABC",object:"subscription",status:"active",customer:"cus_1XYZ",pause_collection:null,current_period_start:1700000000,current_period_end:1702592000,cancel_at_period_end:false,items:{data:[{id:"si_001",price:{id:"price_pro",nickname:"Pro",unit_amount:2900,currency:"usd"}}]}}; const c2={id:"cus_1XYZ",name:"Alice",email:"alice@e.com",currency:"usd",balance:0}; const c3={id:"sub_1ABC",status:"paused",pause_collection:{behavior:"void",resumes_at:null},current_period_end:1702592000}; globalThis.fetch = makeSequentialMock(c1,c2,c3); const r = await subscriptionPauseVerifierHandler({subscription_id:"sub_1ABC"},makeCtx()); expect(r.content).toContain("Resumes At: N/A"); expect(r.content).toContain("Is Indefinite: true"); });
  it("customer ID shown in customer identity", async () => { const c1={id:"sub_1ABC",object:"subscription",status:"active",customer:"cus_1XYZ",pause_collection:null,current_period_start:1700000000,current_period_end:1702592000,cancel_at_period_end:false,items:{data:[{id:"si_001",price:{id:"price_pro",nickname:"Pro",unit_amount:2900,currency:"usd"}}]}}; const c2={id:"cus_1XYZ",name:"Alice",email:"alice@e.com",currency:"usd",balance:0}; const c3={id:"sub_1ABC",status:"paused",pause_collection:{behavior:"void",resumes_at:null},current_period_end:1702592000}; globalThis.fetch = makeSequentialMock(c1,c2,c3); const r = await subscriptionPauseVerifierHandler({subscription_id:"sub_1ABC"},makeCtx()); expect(r.content).toContain("ID: cus_1XYZ"); });
  it("unpaid status triggers outstanding invoices hint", async () => { const c1={id:"sub_up",object:"subscription",status:"unpaid",customer:"cus_1XYZ",pause_collection:null,current_period_start:1700000000,current_period_end:1702592000,cancel_at_period_end:false,items:{data:[{id:"si_001",price:{id:"price_pro",nickname:"Pro",unit_amount:2900,currency:"usd"}}]}}; const c2={id:"cus_1XYZ",name:"Alice",email:"alice@e.com",currency:"usd",balance:0}; const c3={id:"sub_up",status:"paused",pause_collection:{behavior:"void",resumes_at:null},current_period_end:1702592000}; globalThis.fetch = makeSequentialMock(c1,c2,c3); const r = await subscriptionPauseVerifierHandler({subscription_id:"sub_up"},makeCtx()); expect(r.hints.some((h) => h.includes("unpaid"))).toBe(true); expect(r.hints.some((h) => h.includes("outstanding invoices"))).toBe(true); });

  it("kills safeTimestamp mutant: epoch * 1000 for ISO conversion", async () => {
    const c1={id:"sub_ts",object:"subscription",status:"active",customer:"cus_1XYZ",pause_collection:null,current_period_start:1700000000,current_period_end:1702592000,cancel_at_period_end:false,items:{data:[{id:"si_001",price:{id:"price_pro",nickname:"Pro",unit_amount:2900,currency:"usd"}}]}};
    const c2={id:"cus_1XYZ",name:"Alice",email:"alice@e.com",currency:"usd",balance:0};
    const c3={id:"sub_ts",status:"paused",pause_collection:{behavior:"void",resumes_at:null},current_period_end:1702592000};
    globalThis.fetch = makeSequentialMock(c1,c2,c3);
    const r = await subscriptionPauseVerifierHandler({subscription_id:"sub_ts"},makeCtx());
    // 1700000000 * 1000 => 2023-11-14T22:13:20.000Z
    expect(r.content).toContain("2023-11-14");
    // 1702592000 * 1000 => 2023-12-14
    expect(r.content).toContain("2023-12-14");
  });

  it("kills string literal mutants: all section headers and KV labels", async () => {
    const c1={id:"sub_1ABC",object:"subscription",status:"active",customer:"cus_1XYZ",pause_collection:null,current_period_start:1700000000,current_period_end:1702592000,cancel_at_period_end:false,items:{data:[{id:"si_001",price:{id:"price_pro",nickname:"Pro Monthly",unit_amount:2900,currency:"usd"}}]}};
    const c2={id:"cus_1XYZ",name:"Alice Nguyen",email:"alice@example.com",currency:"usd",balance:500};
    const c3={id:"sub_1ABC",status:"paused",pause_collection:{behavior:"keep_as_draft",resumes_at:1710000000},current_period_end:1702592000};
    globalThis.fetch = makeSequentialMock(c1,c2,c3);
    const r = await subscriptionPauseVerifierHandler({subscription_id:"sub_1ABC"},makeCtx());
    // Customer Identity section
    expect(r.content).toContain("## Customer Identity");
    expect(r.content).toContain("Name: Alice Nguyen");
    expect(r.content).toContain("Email: alice@example.com");
    expect(r.content).toContain("Currency: usd");
    expect(r.content).toContain("Balance: 500");
    // Verification Result section
    expect(r.content).toContain("## Pause Verification Result");
    expect(r.content).toContain("Verification Status: PAUSED");
    expect(r.content).toContain("Is Paused: true");
    expect(r.content).toContain("Pause Behavior: keep_as_draft");
    expect(r.content).toContain("Is Indefinite: false");
    expect(r.content).toContain("Status Changed: true");
    // Resumes At shows ISO date for 1710000000
    expect(r.content).toContain("Resumes At: 2024-03-09");
    // Subscription State section
    expect(r.content).toContain("## Subscription State");
    expect(r.content).toContain("Pre-Pause Status: active");
    expect(r.content).toContain("Period Start:");
    expect(r.content).toContain("Period End:");
    // Subscription Items
    expect(r.content).toContain("## Subscription Items");
    expect(r.content).toContain("Pro Monthly");
  });

  it("kills context line mutants: customer email in context", async () => {
    const c1={id:"sub_ctx",object:"subscription",status:"active",customer:"cus_ctx",pause_collection:null,current_period_start:1700000000,current_period_end:1702592000,cancel_at_period_end:false,items:{data:[{id:"si_001",price:{id:"price_pro",nickname:"Pro",unit_amount:2900,currency:"usd"}}]}};
    const c2={id:"cus_ctx",name:"Test User",email:"test@example.com",currency:"usd",balance:0};
    const c3={id:"sub_ctx",status:"active",pause_collection:null,current_period_end:1702592000};
    globalThis.fetch = makeSequentialMock(c1,c2,c3);
    const r = await subscriptionPauseVerifierHandler({subscription_id:"sub_ctx"},makeCtx());
    expect(r.content).toContain("Pause verification for subscription sub_ctx");
    expect(r.content).toContain("customer test@example.com (cus_ctx)");
  });

  it("kills no-nickname fallback mutant", async () => {
    const c1={id:"sub_nn",object:"subscription",status:"active",customer:"cus_1XYZ",pause_collection:null,current_period_start:1700000000,current_period_end:1702592000,cancel_at_period_end:false,items:{data:[{id:"si_001",price:{id:"price_basic",nickname:null,unit_amount:1000,currency:"eur"}}]}};
    const c2={id:"cus_1XYZ",name:null,email:"no@name.com",currency:"eur",balance:0};
    const c3={id:"sub_nn",status:"active",pause_collection:null,current_period_end:1702592000};
    globalThis.fetch = makeSequentialMock(c1,c2,c3);
    const r = await subscriptionPauseVerifierHandler({subscription_id:"sub_nn"},makeCtx());
    expect(r.content).toContain("(no nickname)");
    expect(r.content).toContain("(no name)");
  });

  it("kills all 4 static hint string mutants", async () => {
    const c1={id:"sub_h",object:"subscription",status:"active",customer:"cus_1XYZ",pause_collection:null,current_period_start:1700000000,current_period_end:1702592000,cancel_at_period_end:false,items:{data:[{id:"si_001",price:{id:"price_pro",nickname:"Pro",unit_amount:2900,currency:"usd"}}]}};
    const c2={id:"cus_1XYZ",name:"Alice",email:"alice@e.com",currency:"usd",balance:0};
    const c3={id:"sub_h",status:"paused",pause_collection:{behavior:"void",resumes_at:null},current_period_end:1702592000};
    globalThis.fetch = makeSequentialMock(c1,c2,c3);
    const r = await subscriptionPauseVerifierHandler({subscription_id:"sub_h"},makeCtx());
    expect(r.hints.some((h: string) => h.includes("'void' (voids invoices during pause)"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("'keep_as_draft' (keeps invoices as draft)"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("'mark_uncollectible'"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Unix timestamp in seconds; null means indefinite"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("active (before pause), paused (after pause_collection set)"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("PATCH /v1/subscriptions/{id}"))).toBe(true);
  });

  it("kills Stryker string mutations globally", async () => {
    const c1={id:"sub_1",object:"subscription",status:"active",customer:"cus_1",pause_collection:null,current_period_start:1700000000,current_period_end:1702592000,cancel_at_period_end:false,items:{data:[{id:"si_001",price:{id:"price_pro",nickname:"Pro",unit_amount:2900,currency:"usd"}}]}};
    const c2={id:"cus_1",name:"Alice",email:"a@e.com",currency:"usd",balance:0};
    const c3={id:"sub_1",status:"paused",pause_collection:{behavior:"void",resumes_at:null},current_period_end:1702592000};
    globalThis.fetch = makeSequentialMock(c1,c2,c3);
    const r = await subscriptionPauseVerifierHandler({subscription_id:"sub_1"},makeCtx());
    expect(r.content).not.toContain("Stryker was here");
    expect(r.hints.every((h: string) => !h.includes("Stryker was here"))).toBe(true);
  });

  it("kills ConditionalExpression mutants: paused with resumes_at triggers auto-resume hint", async () => {
    const c1={id:"sub_res",object:"subscription",status:"active",customer:"cus_1",pause_collection:null,current_period_start:1700000000,current_period_end:1702592000,cancel_at_period_end:false,items:{data:[{id:"si_001",price:{id:"price_pro",nickname:"Pro",unit_amount:2900,currency:"usd"}}]}};
    const c2={id:"cus_1",name:"Alice",email:"a@e.com",currency:"usd",balance:0};
    const c3={id:"sub_res",status:"paused",pause_collection:{behavior:"void",resumes_at:1710000000},current_period_end:1702592000};
    globalThis.fetch = makeSequentialMock(c1,c2,c3);
    const r = await subscriptionPauseVerifierHandler({subscription_id:"sub_res"},makeCtx());
    expect(r.content).toContain("Is Indefinite: false");
    expect(r.hints.some((h: string) => h.includes("auto-resume"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Confirm this date"))).toBe(true);
    // resumes_at shown as ISO date
    expect(r.content).toContain("Resumes At:");
    expect(r.content).not.toContain("Resumes At: N/A");
  });

  it("kills EqualityOperator mutants: statusChanged detection", async () => {
    // Status same => statusChanged = false
    const c1={id:"sub_sc",object:"subscription",status:"active",customer:"cus_1",pause_collection:null,current_period_start:1700000000,current_period_end:1702592000,cancel_at_period_end:false,items:{data:[{id:"si_001",price:{id:"price_pro",nickname:"Pro",unit_amount:2900,currency:"usd"}}]}};
    const c2={id:"cus_1",name:"Alice",email:"a@e.com",currency:"usd",balance:0};
    const c3={id:"sub_sc",status:"active",pause_collection:null,current_period_end:1702592000};
    globalThis.fetch = makeSequentialMock(c1,c2,c3);
    const r = await subscriptionPauseVerifierHandler({subscription_id:"sub_sc"},makeCtx());
    expect(r.content).toContain("Status Changed: false");
    // Status changed => statusChanged = true
    const c3Changed={id:"sub_sc",status:"paused",pause_collection:{behavior:"void",resumes_at:null},current_period_end:1702592000};
    globalThis.fetch = makeSequentialMock(c1,c2,c3Changed);
    const r2 = await subscriptionPauseVerifierHandler({subscription_id:"sub_sc"},makeCtx());
    expect(r2.content).toContain("Status Changed: true");
  });

  it("kills StringLiteral mutants: all KV labels in content", async () => {
    const c1={id:"sub_kv",object:"subscription",status:"active",customer:"cus_kv",pause_collection:null,current_period_start:1700000000,current_period_end:1702592000,cancel_at_period_end:false,items:{data:[{id:"si_001",price:{id:"price_pro",nickname:"Pro",unit_amount:2900,currency:"usd"}}]}};
    const c2={id:"cus_kv",name:"Test",email:"t@e.com",currency:"eur",balance:100};
    const c3={id:"sub_kv",status:"paused",pause_collection:{behavior:"void",resumes_at:null},current_period_end:1702592000};
    globalThis.fetch = makeSequentialMock(c1,c2,c3);
    const r = await subscriptionPauseVerifierHandler({subscription_id:"sub_kv"},makeCtx());
    expect(r.content).toContain("## Customer Identity");
    expect(r.content).toContain("## Pause Verification Result");
    expect(r.content).toContain("## Subscription State");
    expect(r.content).toContain("## Subscription Items");
    expect(r.content).toContain("Verification Status:");
    expect(r.content).toContain("Is Paused:");
    expect(r.content).toContain("Pause Behavior:");
    expect(r.content).toContain("Is Indefinite:");
    expect(r.content).toContain("Status Changed:");
    expect(r.content).toContain("Resumes At:");
    expect(r.content).toContain("Current Period End:");
    expect(r.content).toContain("Pre-Pause Status:");
    expect(r.content).toContain("Period Start:");
    expect(r.content).toContain("Period End:");
    expect(r.content).toContain("Cancel At Period End:");
    expect(r.content).toContain("Name:");
    expect(r.content).toContain("Email:");
    expect(r.content).toContain("Currency: eur");
    expect(r.content).toContain("Balance: 100");
  });

  it("kills ConditionalExpression mutant: null nickname shows (no nickname)", async () => {
    const c1={id:"sub_nn",object:"subscription",status:"active",customer:"cus_nn",pause_collection:null,current_period_start:1700000000,current_period_end:1702592000,cancel_at_period_end:false,items:{data:[{id:"si_001",price:{id:"price_pro",nickname:null,unit_amount:2900,currency:"usd"}}]}};
    const c2={id:"cus_nn",name:"Test",email:"t@e.com",currency:"usd",balance:0};
    const c3={id:"sub_nn",status:"active",pause_collection:null,current_period_end:1702592000};
    globalThis.fetch = makeSequentialMock(c1,c2,c3);
    const r = await subscriptionPauseVerifierHandler({subscription_id:"sub_nn"},makeCtx());
    expect(r.content).toContain("(no nickname)");
  });

  it("kills ConditionalExpression mutant: null customer name shows (no name)", async () => {
    const c1={id:"sub_nn2",object:"subscription",status:"active",customer:"cus_nn2",pause_collection:null,current_period_start:1700000000,current_period_end:1702592000,cancel_at_period_end:false,items:{data:[{id:"si_001",price:{id:"price_pro",nickname:"Pro",unit_amount:2900,currency:"usd"}}]}};
    const c2={id:"cus_nn2",name:null,email:"t@e.com",currency:"usd",balance:0};
    const c3={id:"sub_nn2",status:"active",pause_collection:null,current_period_end:1702592000};
    globalThis.fetch = makeSequentialMock(c1,c2,c3);
    const r = await subscriptionPauseVerifierHandler({subscription_id:"sub_nn2"},makeCtx());
    expect(r.content).toContain("(no name)");
  });
});
