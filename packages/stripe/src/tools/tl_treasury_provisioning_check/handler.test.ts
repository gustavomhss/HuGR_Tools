import { describe, it, expect, vi, afterEach } from "vitest";
import { treasuryProvisioningCheckHandler } from "./handler.js";
import { StripeClient } from "../../stripe/client.js";
import type { ToolContext } from "../../server.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function makeJsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function getUrlString(input: RequestInfo | URL): string {
  if (input instanceof Request) return input.url;
  if (input instanceof URL) return input.href;
  return input;
}

function makeCtx(): ToolContext {
  return { stripe: new StripeClient({ apiToken: "sk_test_token_for_unit_tests_only_1234567890" }) };
}

// ─── Mock data ───────────────────────────────────────────────────

const c1HappyPath = {
  id: "acct_test123",
  object: "account",
  business_type: "company",
  country: "US",
  default_currency: "usd",
  charges_enabled: true,
  payouts_enabled: true,
  requirements: { disabled_reason: null, currently_due: [] },
};

const c2HappyPath = {
  object: "list",
  data: [
    {
      id: "treasury",
      object: "capability",
      account: "acct_test123",
      status: "active",
      requirements: { disabled_reason: null, currently_due: [] },
    },
  ],
};

const c3HappyPath = {
  object: "list",
  data: [
    {
      id: "fca_test456",
      object: "financial_connections.account",
      institution_name: "Chase",
      status: "active",
      subcategory: "checking",
    },
  ],
  has_more: false,
};

const c4HappyPath = {
  object: "list",
  data: [
    {
      id: "fa_test789",
      object: "treasury.financial_account",
      status: "open",
      country: "US",
      currency: "usd",
    },
  ],
  has_more: false,
};

const c5HappyPath = {
  id: "fa_test789",
  object: "treasury.financial_account",
  status: "open",
  country: "US",
  currency: "usd",
  features: {
    inbound_flows: { requested: true, status: "active", status_details: [] },
    outbound_payments: { requested: true, status: "active", status_details: [] },
  },
  balance: {
    cash: { usd: 500000 },
    inbound_pending: { usd: 0 },
    outbound_pending: { usd: 0 },
  },
};

// ─── Tests ───────────────────────────────────────────────────────

describe("treasuryProvisioningCheckHandler", () => {
  it("all 5 gates pass — account fully provisioning-ready", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrlString(input);
      if (url.includes("/v1/accounts/acct_test123/capabilities"))
        return makeJsonResponse(c2HappyPath);
      if (url.includes("/v1/financial_connections/accounts"))
        return makeJsonResponse(c3HappyPath);
      if (url.includes("/v1/treasury/financial_accounts/fa_test789"))
        return makeJsonResponse(c5HappyPath);
      if (url.includes("/v1/treasury/financial_accounts"))
        return makeJsonResponse(c4HappyPath);
      return makeJsonResponse(c1HappyPath);
    });

    const result = await treasuryProvisioningCheckHandler(
      { account_id: "acct_test123" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("5/5 gates passed");
    expect(result.content).toContain("PASS");
    expect(result.content).toContain("Treasury Capability");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.content).not.toContain("Stryker was here");
    // CSV headers
    expect(result.content).toContain("Gate");
    expect(result.content).toContain("Status");
    expect(result.content).toContain("Detail");
    // Section headers
    expect(result.content).toContain("Provisioning Gate Status");
    // Static hints content
    expect(result.hints.some((h) => h.includes("Treasury"))).toBe(true);
    expect(result.hints.some((h) => h.includes("gate"))).toBe(true);

    expect(result.content).toContain("Gate");
    expect(result.content).toContain("Status");
    expect(result.content).toContain("Detail");
    expect(result.hints.some((h) => h.includes("All 5 provisioning gates passed"))).toBe(true);

  });

  it("account not found — c1 returns 404", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          error: {
            type: "invalid_request_error",
            code: "resource_missing",
            message: "No such account: acct_notfound",
          },
        }),
        { status: 404, headers: { "Content-Type": "application/json" } },
      );
    });

    await expect(
      treasuryProvisioningCheckHandler({ account_id: "acct_notfound" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("treasury capability inactive — all gates fail when no FA or bank connections", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrlString(input);
      if (url.includes("/v1/accounts/acct_test001/capabilities")) {
        return makeJsonResponse({
          object: "list",
          data: [
            {
              id: "treasury",
              object: "capability",
              account: "acct_test001",
              status: "inactive",
              requirements: {
                disabled_reason: "requirements.past_due",
                currently_due: ["individual.verification.document"],
              },
            },
          ],
        });
      }
      if (url.includes("/v1/financial_connections/accounts"))
        return makeJsonResponse({ object: "list", data: [], has_more: false });
      if (url.includes("/v1/treasury/financial_accounts"))
        return makeJsonResponse({ object: "list", data: [], has_more: false });
      return makeJsonResponse({
        id: "acct_test001",
        object: "account",
        business_type: "company",
        country: "US",
        default_currency: "usd",
        charges_enabled: true,
        payouts_enabled: false,
        requirements: { disabled_reason: null, currently_due: [] },
      });
    });

    const result = await treasuryProvisioningCheckHandler(
      { account_id: "acct_test001" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("0/5 gates passed");
    expect(result.content).toContain("FAIL");
    expect(result.content).toContain("inactive");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("Treasury capability is not active"))).toBe(true);
    expect(
      result.hints.some((h) => h.includes("No active Financial Connections found")),
    ).toBe(true);

  });

  it("3/5 gates pass — inbound and outbound features not active", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = getUrlString(input);
      if (url.includes("/v1/accounts/acct_test002/capabilities")) {
        return makeJsonResponse({
          object: "list",
          data: [
            {
              id: "treasury",
              object: "capability",
              account: "acct_test002",
              status: "active",
              requirements: { disabled_reason: null, currently_due: [] },
            },
          ],
        });
      }
      if (url.includes("/v1/financial_connections/accounts")) {
        return makeJsonResponse({
          object: "list",
          data: [
            {
              id: "fca_test999",
              object: "financial_connections.account",
              institution_name: "Bank of America",
              status: "active",
              subcategory: "checking",
            },
          ],
          has_more: false,
        });
      }
      if (url.includes("/v1/treasury/financial_accounts/fa_test222")) {
        return makeJsonResponse({
          id: "fa_test222",
          object: "treasury.financial_account",
          status: "open",
          country: "US",
          currency: "usd",
          features: {
            inbound_flows: {
              requested: true,
              status: "pending",
              status_details: [{ code: "requirements_past_due", resolution: "provide_information" }],
            },
            outbound_payments: {
              requested: false,
              status: "inactive",
              status_details: [],
            },
          },
          balance: { cash: { usd: 0 }, inbound_pending: { usd: 0 }, outbound_pending: { usd: 0 } },
        });
      }
      if (url.includes("/v1/treasury/financial_accounts")) {
        return makeJsonResponse({
          object: "list",
          data: [
            {
              id: "fa_test222",
              object: "treasury.financial_account",
              status: "open",
              country: "US",
              currency: "usd",
            },
          ],
          has_more: false,
        });
      }
      return makeJsonResponse({
        id: "acct_test002",
        object: "account",
        business_type: "company",
        country: "US",
        default_currency: "usd",
        charges_enabled: true,
        payouts_enabled: true,
        requirements: { disabled_reason: null, currently_due: [] },
      });
    });

    const result = await treasuryProvisioningCheckHandler(
      { account_id: "acct_test002" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("3/5 gates passed");
    expect(result.content).toContain("pending");
    expect(result.content).toContain("inactive");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("gate(s) failed"))).toBe(true);

  });

  it("context line shows gate pass count", async () => { globalThis.fetch = vi.fn(async(input)=>{ const u=getUrlString(input); if(u.includes("/v1/accounts/acct_test123/capabilities")) return makeJsonResponse(c2HappyPath); if(u.includes("/v1/financial_connections/accounts")) return makeJsonResponse(c3HappyPath); if(u.includes("/v1/treasury/financial_accounts/fa_test789")) return makeJsonResponse(c5HappyPath); if(u.includes("/v1/treasury/financial_accounts")) return makeJsonResponse(c4HappyPath); return makeJsonResponse(c1HappyPath); }); const r = await treasuryProvisioningCheckHandler({account_id:"acct_test123"},makeCtx()); expect(r.content).toContain("5/5 gates passed"); });
  it("gate table has correct CSV headers", async () => { globalThis.fetch = vi.fn(async(input)=>{ const u=getUrlString(input); if(u.includes("/v1/accounts/acct_test123/capabilities")) return makeJsonResponse(c2HappyPath); if(u.includes("/v1/financial_connections/accounts")) return makeJsonResponse(c3HappyPath); if(u.includes("/v1/treasury/financial_accounts/fa_test789")) return makeJsonResponse(c5HappyPath); if(u.includes("/v1/treasury/financial_accounts")) return makeJsonResponse(c4HappyPath); return makeJsonResponse(c1HappyPath); }); const r = await treasuryProvisioningCheckHandler({account_id:"acct_test123"},makeCtx()); expect(r.content).toContain("Gate"); expect(r.content).toContain("Status"); expect(r.content).toContain("Detail"); });
  it("Treasury Capability gate shown", async () => { globalThis.fetch = vi.fn(async(input)=>{ const u=getUrlString(input); if(u.includes("/v1/accounts/acct_test123/capabilities")) return makeJsonResponse(c2HappyPath); if(u.includes("/v1/financial_connections/accounts")) return makeJsonResponse(c3HappyPath); if(u.includes("/v1/treasury/financial_accounts/fa_test789")) return makeJsonResponse(c5HappyPath); if(u.includes("/v1/treasury/financial_accounts")) return makeJsonResponse(c4HappyPath); return makeJsonResponse(c1HappyPath); }); const r = await treasuryProvisioningCheckHandler({account_id:"acct_test123"},makeCtx()); expect(r.content).toContain("Treasury Capability"); expect(r.content).toContain("PASS"); });
  it("static hints present when all pass", async () => { globalThis.fetch = vi.fn(async(input)=>{ const u=getUrlString(input); if(u.includes("/v1/accounts/acct_test123/capabilities")) return makeJsonResponse(c2HappyPath); if(u.includes("/v1/financial_connections/accounts")) return makeJsonResponse(c3HappyPath); if(u.includes("/v1/treasury/financial_accounts/fa_test789")) return makeJsonResponse(c5HappyPath); if(u.includes("/v1/treasury/financial_accounts")) return makeJsonResponse(c4HappyPath); return makeJsonResponse(c1HappyPath); }); const r = await treasuryProvisioningCheckHandler({account_id:"acct_test123"},makeCtx()); expect(r.hints.some((h) => h.includes("All 5 provisioning gates passed"))).toBe(true); });
  it("validates account_id required", async () => { await expect(treasuryProvisioningCheckHandler({},makeCtx())).rejects.toThrow(); });
  it("no FA found still produces output with 0/5", async () => { globalThis.fetch = vi.fn(async(input)=>{ const u=getUrlString(input); if(u.includes("/v1/accounts/acct_test001/capabilities")) return makeJsonResponse({object:"list",data:[{id:"treasury",object:"capability",account:"acct_test001",status:"inactive",requirements:{disabled_reason:"requirements.past_due",currently_due:["individual.verification.document"]}}]}); if(u.includes("/v1/financial_connections/accounts")) return makeJsonResponse({object:"list",data:[],has_more:false}); if(u.includes("/v1/treasury/financial_accounts")) return makeJsonResponse({object:"list",data:[],has_more:false}); return makeJsonResponse({id:"acct_test001",object:"account",business_type:"company",country:"US",default_currency:"usd",charges_enabled:true,payouts_enabled:false,requirements:{disabled_reason:null,currently_due:[]}}); }); const r = await treasuryProvisioningCheckHandler({account_id:"acct_test001"},makeCtx()); expect(r.content).toContain("0/5 gates passed"); });
  it("FinancialAccount summary shows KV fields when FA exists", async () => { globalThis.fetch = vi.fn(async(input)=>{ const u=getUrlString(input); if(u.includes("/v1/accounts/acct_test123/capabilities")) return makeJsonResponse(c2HappyPath); if(u.includes("/v1/financial_connections/accounts")) return makeJsonResponse(c3HappyPath); if(u.includes("/v1/treasury/financial_accounts/fa_test789")) return makeJsonResponse(c5HappyPath); if(u.includes("/v1/treasury/financial_accounts")) return makeJsonResponse(c4HappyPath); return makeJsonResponse(c1HappyPath); }); const r = await treasuryProvisioningCheckHandler({account_id:"acct_test123"},makeCtx()); expect(r.content).toContain("## FinancialAccount Summary"); expect(r.content).toContain("ID: fa_test789"); expect(r.content).toContain("Status: open"); expect(r.content).toContain("Inbound Flows: active"); expect(r.content).toContain("Outbound Payments: active"); expect(r.content).toContain("Cash Balance (USD): 5000.00"); });
  it("Bank Connections section shows institution name and subcategory", async () => { globalThis.fetch = vi.fn(async(input)=>{ const u=getUrlString(input); if(u.includes("/v1/accounts/acct_test123/capabilities")) return makeJsonResponse(c2HappyPath); if(u.includes("/v1/financial_connections/accounts")) return makeJsonResponse(c3HappyPath); if(u.includes("/v1/treasury/financial_accounts/fa_test789")) return makeJsonResponse(c5HappyPath); if(u.includes("/v1/treasury/financial_accounts")) return makeJsonResponse(c4HappyPath); return makeJsonResponse(c1HappyPath); }); const r = await treasuryProvisioningCheckHandler({account_id:"acct_test123"},makeCtx()); expect(r.content).toContain("## Linked Bank Connections"); expect(r.content).toContain("Chase"); expect(r.content).toContain("checking"); expect(r.content).toContain("fca_test456"); });
  it("all 5 gate names shown in gate table", async () => { globalThis.fetch = vi.fn(async(input)=>{ const u=getUrlString(input); if(u.includes("/v1/accounts/acct_test123/capabilities")) return makeJsonResponse(c2HappyPath); if(u.includes("/v1/financial_connections/accounts")) return makeJsonResponse(c3HappyPath); if(u.includes("/v1/treasury/financial_accounts/fa_test789")) return makeJsonResponse(c5HappyPath); if(u.includes("/v1/treasury/financial_accounts")) return makeJsonResponse(c4HappyPath); return makeJsonResponse(c1HappyPath); }); const r = await treasuryProvisioningCheckHandler({account_id:"acct_test123"},makeCtx()); expect(r.content).toContain("Treasury Capability"); expect(r.content).toContain("Bank Account Verified"); expect(r.content).toContain("FinancialAccount Active"); expect(r.content).toContain("InboundTransfer Enabled"); expect(r.content).toContain("OutboundPayment Enabled"); });
  it("no FA shows No FinancialAccount found message", async () => { globalThis.fetch = vi.fn(async(input)=>{ const u=getUrlString(input); if(u.includes("/v1/accounts/acct_test001/capabilities")) return makeJsonResponse({object:"list",data:[{id:"treasury",object:"capability",account:"acct_test001",status:"inactive",requirements:null}]}); if(u.includes("/v1/financial_connections/accounts")) return makeJsonResponse({object:"list",data:[],has_more:false}); if(u.includes("/v1/treasury/financial_accounts")) return makeJsonResponse({object:"list",data:[],has_more:false}); return makeJsonResponse({id:"acct_test001",object:"account",business_type:"company",country:"US",default_currency:"usd",charges_enabled:true,payouts_enabled:false,requirements:{disabled_reason:null,currently_due:[]}}); }); const r = await treasuryProvisioningCheckHandler({account_id:"acct_test001"},makeCtx()); expect(r.content).toContain("No FinancialAccount found"); expect(r.content).toContain("No active bank connections found"); });
  it("all static hints always present in happy path", async () => { globalThis.fetch = vi.fn(async(input)=>{ const u=getUrlString(input); if(u.includes("/v1/accounts/acct_test123/capabilities")) return makeJsonResponse(c2HappyPath); if(u.includes("/v1/financial_connections/accounts")) return makeJsonResponse(c3HappyPath); if(u.includes("/v1/treasury/financial_accounts/fa_test789")) return makeJsonResponse(c5HappyPath); if(u.includes("/v1/treasury/financial_accounts")) return makeJsonResponse(c4HappyPath); return makeJsonResponse(c1HappyPath); }); const r = await treasuryProvisioningCheckHandler({account_id:"acct_test123"},makeCtx()); expect(r.hints.some((h) => h.includes("active, inactive, pending, unrequested"))).toBe(true); expect(r.hints.some((h) => h.includes("open, closed, restricted"))).toBe(true); expect(r.hints.some((h) => h.includes("active, inactive, disconnected"))).toBe(true); expect(r.hints.some((h) => h.includes("All 5 gates must show PASS"))).toBe(true); });
  it("FA status not open triggers FA status hint", async () => { const c5Restricted = {...c5HappyPath, status: "restricted"}; globalThis.fetch = vi.fn(async(input)=>{ const u=getUrlString(input); if(u.includes("/v1/accounts/acct_test123/capabilities")) return makeJsonResponse(c2HappyPath); if(u.includes("/v1/financial_connections/accounts")) return makeJsonResponse(c3HappyPath); if(u.includes("/v1/treasury/financial_accounts/fa_test789")) return makeJsonResponse(c5Restricted); if(u.includes("/v1/treasury/financial_accounts")) return makeJsonResponse(c4HappyPath); return makeJsonResponse(c1HappyPath); }); const r = await treasuryProvisioningCheckHandler({account_id:"acct_test123"},makeCtx()); expect(r.hints.some((h) => h.includes("restricted"))).toBe(true); expect(r.hints.some((h) => h.includes("must be 'open'"))).toBe(true); });

  it("degraded capabilities shows partial data hint", async () => {
    globalThis.fetch = vi.fn(async(input: RequestInfo|URL)=>{
      const u=getUrlString(input);
      if(u.includes("/v1/accounts/acct_test123/capabilities")) return new Response("Server Error", {status: 500});
      if(u.includes("/v1/financial_connections/accounts")) return makeJsonResponse(c3HappyPath);
      if(u.includes("/v1/treasury/financial_accounts/fa_test789")) return makeJsonResponse(c5HappyPath);
      if(u.includes("/v1/treasury/financial_accounts")) return makeJsonResponse(c4HappyPath);
      return makeJsonResponse(c1HappyPath);
    });
    const r = await treasuryProvisioningCheckHandler({account_id:"acct_test123"},makeCtx());
    expect(r.hints.some((h: string) => h.includes("Partial data:"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Capabilities"))).toBe(true);
  });

  it("treasury capability unrequested shows in gate detail", async () => {
    // No treasury capability in the list at all
    globalThis.fetch = vi.fn(async(input: RequestInfo|URL)=>{
      const u=getUrlString(input);
      if(u.includes("/v1/accounts/acct_test123/capabilities")) return makeJsonResponse({ object: "list", data: [{ id: "card_payments", object: "capability", account: "acct_test123", status: "active", requirements: null }] });
      if(u.includes("/v1/financial_connections/accounts")) return makeJsonResponse({ object: "list", data: [], has_more: false });
      if(u.includes("/v1/treasury/financial_accounts")) return makeJsonResponse({ object: "list", data: [], has_more: false });
      return makeJsonResponse(c1HappyPath);
    });
    const r = await treasuryProvisioningCheckHandler({account_id:"acct_test123"},makeCtx());
    expect(r.content).toContain("unrequested");
    expect(r.content).toContain("FAIL");
    expect(r.hints.some((h: string) => h.includes("Treasury capability is not active"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("request activation via Stripe Dashboard"))).toBe(true);
  });

  it("feature status values hint present", async () => {
    globalThis.fetch = vi.fn(async(input: RequestInfo|URL)=>{ const u=getUrlString(input); if(u.includes("/v1/accounts/acct_test123/capabilities")) return makeJsonResponse(c2HappyPath); if(u.includes("/v1/financial_connections/accounts")) return makeJsonResponse(c3HappyPath); if(u.includes("/v1/treasury/financial_accounts/fa_test789")) return makeJsonResponse(c5HappyPath); if(u.includes("/v1/treasury/financial_accounts")) return makeJsonResponse(c4HappyPath); return makeJsonResponse(c1HappyPath); });
    const r = await treasuryProvisioningCheckHandler({account_id:"acct_test123"},makeCtx());
    expect(r.hints.some((h: string) => h.includes("Feature status values for inbound_flows and outbound_payments"))).toBe(true);
  });

});
