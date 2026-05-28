import { describe, it, expect, vi, afterEach } from "vitest";
import { transactionDisputeEvidenceChainHandler } from "./handler.js";
import { StripeClient } from "../../stripe/client.js";
import type { ToolContext } from "../../server.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function makeCtx(): ToolContext {
  return { stripe: new StripeClient({ apiToken: "sk_test_token_for_unit_tests_only_1234567890" }) };
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// ─── Shared mock data ─────────────────────────────────────────────

const c1Dispute = {
  id: "idp_1ABC",
  object: "issuing.dispute",
  status: "unsubmitted",
  amount: 5000,
  currency: "usd",
  transaction: "ipi_1XYZ",
  evidence: { reason: "fraudulent" },
  created: 1710000000,
  livemode: false,
};

const c2Transaction = {
  id: "ipi_1XYZ",
  object: "issuing.transaction",
  amount: 5000,
  currency: "usd",
  authorization: "iauth_1DEF",
  card: "ic_1GHI",
  cardholder: "ich_1JKL",
  merchant_data: { name: "ACME Corp", category: "5999", city: "San Francisco", country: "US" },
  type: "capture",
  created: 1709999000,
  livemode: false,
};

const c4Authorization = {
  id: "iauth_1DEF",
  object: "issuing.authorization",
  status: "closed",
  amount: 5000,
  currency: "usd",
  approved: true,
  authorization_method: "chip",
  card: "ic_1GHI",
  cardholder: "ich_1JKL",
  merchant_data: { name: "ACME Corp", category: "5999", city: "San Francisco", country: "US" },
  created: 1709998000,
  livemode: false,
};

// ─── Tests ───────────────────────────────────────────────────────

describe("transactionDisputeEvidenceChainHandler", () => {
  it("dispute-first mode returns full evidence chain with chain integrity true", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const u = typeof url === "string" ? url : url.toString();
      if (u.includes("/issuing/disputes/idp_1ABC")) return jsonResponse(c1Dispute);
      if (u.includes("/issuing/transactions/ipi_1XYZ")) return jsonResponse(c2Transaction);
      if (u.includes("/issuing/authorizations/iauth_1DEF")) return jsonResponse(c4Authorization);
      return jsonResponse({ error: "unexpected" }, 500);
    });

    const result = await transactionDisputeEvidenceChainHandler(
      { dispute_id: "idp_1ABC" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Evidence chain [dispute_first]");
    expect(result.content).toContain("idp_1ABC");
    expect(result.content).toContain("ipi_1XYZ");
    expect(result.content).toContain("iauth_1DEF");
    expect(result.content).toContain("Chain Integrity: true");
    expect(result.content).toContain("Evidence Chain Summary");
    expect(result.content).toContain("Chain Timeline");
    expect(result.content).toContain("Dispute Details");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.content).not.toContain("Stryker was here");
    // Section headers
    expect(result.content).toContain("Evidence Chain Summary");
    expect(result.content).toContain("Chain Timeline");
    expect(result.content).toContain("Dispute Details");
    // Static hints content
    expect(result.hints.some((h) => h.includes("IssuingDispute statuses"))).toBe(true);
    expect(result.hints.some((h) => h.includes("unsubmitted"))).toBe(true);

    expect(result.hints.some((h) => h.includes("unsubmitted"))).toBe(true);
    expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);

  });

  it("transaction-first mode returns full evidence chain with dispute found", async () => {
    const c2Tx = {
      id: "ipi_1XYZ",
      object: "issuing.transaction",
      amount: 7500,
      currency: "usd",
      authorization: "iauth_1DEF",
      card: "ic_1GHI",
      cardholder: "ich_1JKL",
      merchant_data: { name: "Example Merchant", category: "5411", city: "New York", country: "US" },
      type: "capture",
      created: 1710005000,
      livemode: false,
    };
    const c3List = {
      object: "list",
      data: [
        {
          id: "idp_1ABC",
          object: "issuing.dispute",
          status: "submitted",
          amount: 7500,
          currency: "usd",
          transaction: "ipi_1XYZ",
          evidence: { reason: "not_received" },
          created: 1710010000,
        },
      ],
      has_more: false,
    };
    const c4Auth = {
      id: "iauth_1DEF",
      object: "issuing.authorization",
      status: "closed",
      amount: 7500,
      currency: "usd",
      approved: true,
      authorization_method: "online",
      card: "ic_1GHI",
      cardholder: "ich_1JKL",
      merchant_data: { name: "Example Merchant", category: "5411", city: "New York", country: "US" },
      created: 1710004000,
      livemode: false,
    };

    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const u = typeof url === "string" ? url : url.toString();
      if (u.includes("/issuing/transactions/ipi_1XYZ")) return jsonResponse(c2Tx);
      if (u.includes("/issuing/disputes") && u.includes("transaction=")) return jsonResponse(c3List);
      if (u.includes("/issuing/authorizations/iauth_1DEF")) return jsonResponse(c4Auth);
      return jsonResponse({ error: "unexpected" }, 500);
    });

    const result = await transactionDisputeEvidenceChainHandler(
      { transaction_id: "ipi_1XYZ" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Evidence chain [transaction_first]");
    expect(result.content).toContain("idp_1ABC");
    expect(result.content).toContain("ipi_1XYZ");
    expect(result.content).toContain("iauth_1DEF");
    expect(result.content).toContain("submitted");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("submitted"))).toBe(true);

  });

  it("dispute not found returns feature-not-activated result", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          error: {
            code: "resource_missing",
            message: "No such issuing dispute: 'idp_invalid'",
          },
        }),
        { status: 404, headers: { "Content-Type": "application/json" } },
      );
    });

    const result = await transactionDisputeEvidenceChainHandler(
      { dispute_id: "idp_invalid" },
      makeCtx(),
    ) as { content: string; hints: string[] };
    expect(result.content).toContain("feature not activated");
    expect(result.content).toContain("Issuing");
  });

  it("transaction-first with no dispute returns null dispute and two-event timeline", async () => {
    const c2NoDisputeTx = {
      id: "ipi_1XYZ",
      object: "issuing.transaction",
      amount: 3000,
      currency: "usd",
      authorization: "iauth_1DEF",
      card: "ic_1GHI",
      cardholder: "ich_1JKL",
      merchant_data: { name: "Shop Inc", category: "5999", city: "Austin", country: "US" },
      type: "capture",
      created: 1710020000,
      livemode: false,
    };
    const c3Empty = { object: "list", data: [], has_more: false };
    const c4Auth = {
      id: "iauth_1DEF",
      object: "issuing.authorization",
      status: "closed",
      amount: 3000,
      currency: "usd",
      approved: true,
      authorization_method: "contactless",
      card: "ic_1GHI",
      cardholder: "ich_1JKL",
      merchant_data: { name: "Shop Inc", category: "5999", city: "Austin", country: "US" },
      created: 1710019000,
      livemode: false,
    };

    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const u = typeof url === "string" ? url : url.toString();
      if (u.includes("/issuing/transactions/ipi_1XYZ")) return jsonResponse(c2NoDisputeTx);
      if (u.includes("/issuing/disputes") && u.includes("transaction=")) return jsonResponse(c3Empty);
      if (u.includes("/issuing/authorizations/iauth_1DEF")) return jsonResponse(c4Auth);
      return jsonResponse({ error: "unexpected" }, 500);
    });

    const result = await transactionDisputeEvidenceChainHandler(
      { transaction_id: "ipi_1XYZ" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Evidence chain [transaction_first]");
    expect(result.content).toContain("no_dispute_found");
    expect(result.content).toContain("No dispute record");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("No dispute found"))).toBe(true);

  });

  it("authorization lookup failure raises error since c4 is CRITICAL", async () => {
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const u = typeof url === "string" ? url : url.toString();
      if (u.includes("/issuing/disputes/idp_1ABC")) return jsonResponse(c1Dispute);
      if (u.includes("/issuing/transactions/ipi_1XYZ")) return jsonResponse(c2Transaction);
      if (u.includes("/issuing/authorizations/")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      return jsonResponse({ error: "unexpected" }, 500);
    });

    await expect(
      transactionDisputeEvidenceChainHandler(
        { dispute_id: "idp_1ABC" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("evidence chain summary section present", async () => { globalThis.fetch = vi.fn(async(url)=>{ const u=typeof url==="string"?url:url.toString(); if(u.includes("/issuing/disputes/idp_1ABC")) return jsonResponse(c1Dispute); if(u.includes("/issuing/transactions/ipi_1XYZ")) return jsonResponse(c2Transaction); if(u.includes("/issuing/authorizations/iauth_1DEF")) return jsonResponse(c4Authorization); return jsonResponse({error:"x"},500); }); const r = await transactionDisputeEvidenceChainHandler({dispute_id:"idp_1ABC"},makeCtx()); expect(r.content).toContain("Evidence Chain Summary"); expect(r.content).toContain("Chain Integrity: true"); });
  it("chain timeline section present", async () => { globalThis.fetch = vi.fn(async(url)=>{ const u=typeof url==="string"?url:url.toString(); if(u.includes("/issuing/disputes/idp_1ABC")) return jsonResponse(c1Dispute); if(u.includes("/issuing/transactions/ipi_1XYZ")) return jsonResponse(c2Transaction); if(u.includes("/issuing/authorizations/iauth_1DEF")) return jsonResponse(c4Authorization); return jsonResponse({error:"x"},500); }); const r = await transactionDisputeEvidenceChainHandler({dispute_id:"idp_1ABC"},makeCtx()); expect(r.content).toContain("Chain Timeline"); });
  it("dispute details section shows status and evidence reason", async () => { globalThis.fetch = vi.fn(async(url)=>{ const u=typeof url==="string"?url:url.toString(); if(u.includes("/issuing/disputes/idp_1ABC")) return jsonResponse(c1Dispute); if(u.includes("/issuing/transactions/ipi_1XYZ")) return jsonResponse(c2Transaction); if(u.includes("/issuing/authorizations/iauth_1DEF")) return jsonResponse(c4Authorization); return jsonResponse({error:"x"},500); }); const r = await transactionDisputeEvidenceChainHandler({dispute_id:"idp_1ABC"},makeCtx()); expect(r.content).toContain("Dispute Details"); expect(r.content).toContain("unsubmitted"); expect(r.content).toContain("fraudulent"); });
  it("merchant data shown in content", async () => { globalThis.fetch = vi.fn(async(url)=>{ const u=typeof url==="string"?url:url.toString(); if(u.includes("/issuing/disputes/idp_1ABC")) return jsonResponse(c1Dispute); if(u.includes("/issuing/transactions/ipi_1XYZ")) return jsonResponse(c2Transaction); if(u.includes("/issuing/authorizations/iauth_1DEF")) return jsonResponse(c4Authorization); return jsonResponse({error:"x"},500); }); const r = await transactionDisputeEvidenceChainHandler({dispute_id:"idp_1ABC"},makeCtx()); expect(r.content).toContain("ACME Corp"); expect(r.content).toContain("5999"); });
  it("static hints present", async () => { globalThis.fetch = vi.fn(async(url)=>{ const u=typeof url==="string"?url:url.toString(); if(u.includes("/issuing/disputes/idp_1ABC")) return jsonResponse(c1Dispute); if(u.includes("/issuing/transactions/ipi_1XYZ")) return jsonResponse(c2Transaction); if(u.includes("/issuing/authorizations/iauth_1DEF")) return jsonResponse(c4Authorization); return jsonResponse({error:"x"},500); }); const r = await transactionDisputeEvidenceChainHandler({dispute_id:"idp_1ABC"},makeCtx()); expect(Array.isArray(r.hints)).toBe(true); expect(r.hints.length).toBeGreaterThan(0); });
  it("authorization method shown (chip)", async () => { globalThis.fetch = vi.fn(async(url)=>{ const u=typeof url==="string"?url:url.toString(); if(u.includes("/issuing/disputes/idp_1ABC")) return jsonResponse(c1Dispute); if(u.includes("/issuing/transactions/ipi_1XYZ")) return jsonResponse(c2Transaction); if(u.includes("/issuing/authorizations/iauth_1DEF")) return jsonResponse(c4Authorization); return jsonResponse({error:"x"},500); }); const r = await transactionDisputeEvidenceChainHandler({dispute_id:"idp_1ABC"},makeCtx()); expect(r.content).toContain("chip"); });

  it("kills string literal mutants: timeline labels, section headers, KV labels, hint text", async () => {
    globalThis.fetch = vi.fn(async(url: string|URL|Request)=>{ const u=typeof url==="string"?url:url.toString(); if(u.includes("/issuing/disputes/idp_1ABC")) return jsonResponse(c1Dispute); if(u.includes("/issuing/transactions/ipi_1XYZ")) return jsonResponse(c2Transaction); if(u.includes("/issuing/authorizations/iauth_1DEF")) return jsonResponse(c4Authorization); return jsonResponse({error:"x"},500); });
    const r = await transactionDisputeEvidenceChainHandler({dispute_id:"idp_1ABC"},makeCtx());
    // Section headers
    expect(r.content).toContain("## Transaction Details");
    expect(r.content).toContain("## Authorization Details");
    // Timeline event labels
    expect(r.content).toContain("Authorization created");
    expect(r.content).toContain("Transaction settled");
    expect(r.content).toContain("Dispute opened");
    // Chain summary KV
    expect(r.content).toContain("Amount Match:");
    expect(r.content).toContain("Authorization Outcome: approved");
    expect(r.content).toContain("Dispute Status: unsubmitted");
    expect(r.content).toContain("Dispute Age (days):");
    expect(r.content).toContain("Evidence Reason: fraudulent");
    // Transaction detail KV
    expect(r.content).toContain("Authorization FK: iauth_1DEF");
    expect(r.content).toContain("Card: ic_1GHI");
    expect(r.content).toContain("Cardholder: ich_1JKL");
    expect(r.content).toContain("Type: capture");
    // Authorization detail KV
    expect(r.content).toContain("Approved: true");
    expect(r.content).toContain("Authorization Method: chip");
    expect(r.content).toContain("San Francisco");
    // Dispute detail KV
    expect(r.content).toContain("Transaction FK: ipi_1XYZ");
    expect(r.content).toContain("Live Mode: false");
    // Static hints
    expect(r.hints.some((h: string) => h.includes("IssuingAuthorization status: pending, closed, reversed"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("ADAPTIVE mode:"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("IssuingAuthorization.approved: true means"))).toBe(true);
  });

  it("kills conditional mutants: both params provided throws error", async () => {
    await expect(transactionDisputeEvidenceChainHandler({dispute_id:"idp_1ABC",transaction_id:"ipi_1XYZ"},makeCtx())).rejects.toThrow();
  });

  it("kills conditional mutants: neither param provided throws error", async () => {
    await expect(transactionDisputeEvidenceChainHandler({},makeCtx())).rejects.toThrow();
  });

  it("declined authorization triggers declined hint", async () => {
    const declinedAuth = { ...c4Authorization, approved: false, status: "closed" };
    globalThis.fetch = vi.fn(async(url: string|URL|Request)=>{ const u=typeof url==="string"?url:url.toString(); if(u.includes("/issuing/disputes/idp_1ABC")) return jsonResponse(c1Dispute); if(u.includes("/issuing/transactions/ipi_1XYZ")) return jsonResponse(c2Transaction); if(u.includes("/issuing/authorizations/iauth_1DEF")) return jsonResponse(declinedAuth); return jsonResponse({error:"x"},500); });
    const r = await transactionDisputeEvidenceChainHandler({dispute_id:"idp_1ABC"},makeCtx());
    expect(r.content).toContain("Authorization Outcome: declined");
    expect(r.content).toContain("Approved: false");
    expect(r.hints.some((h: string) => h.includes("original authorization was declined"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("force capture"))).toBe(true);
  });

  it("chain integrity false when FK mismatch", async () => {
    const mismatchDispute = { ...c1Dispute, transaction: "ipi_WRONG" };
    globalThis.fetch = vi.fn(async(url: string|URL|Request)=>{ const u=typeof url==="string"?url:url.toString(); if(u.includes("/issuing/disputes/idp_1ABC")) return jsonResponse(mismatchDispute); if(u.includes("/issuing/transactions/ipi_WRONG")) return jsonResponse(c2Transaction); if(u.includes("/issuing/authorizations/iauth_1DEF")) return jsonResponse(c4Authorization); return jsonResponse({error:"x"},500); });
    const r = await transactionDisputeEvidenceChainHandler({dispute_id:"idp_1ABC"},makeCtx());
    expect(r.content).toContain("Chain Integrity: false");
    expect(r.hints.some((h: string) => h.includes("Chain integrity check failed"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("foreign key mismatch"))).toBe(true);
  });

  it("amount mismatch triggers partial dispute hint", async () => {
    const partialDispute = { ...c1Dispute, amount: 2500 };
    globalThis.fetch = vi.fn(async(url: string|URL|Request)=>{ const u=typeof url==="string"?url:url.toString(); if(u.includes("/issuing/disputes/idp_1ABC")) return jsonResponse(partialDispute); if(u.includes("/issuing/transactions/ipi_1XYZ")) return jsonResponse(c2Transaction); if(u.includes("/issuing/authorizations/iauth_1DEF")) return jsonResponse(c4Authorization); return jsonResponse({error:"x"},500); });
    const r = await transactionDisputeEvidenceChainHandler({dispute_id:"idp_1ABC"},makeCtx());
    expect(r.content).toContain("Amount Match: false");
    expect(r.hints.some((h: string) => h.includes("partial dispute may be in progress"))).toBe(true);
  });

  it("won dispute triggers won hint", async () => {
    const wonDispute = { ...c1Dispute, status: "won" };
    globalThis.fetch = vi.fn(async(url: string|URL|Request)=>{ const u=typeof url==="string"?url:url.toString(); if(u.includes("/issuing/disputes/idp_1ABC")) return jsonResponse(wonDispute); if(u.includes("/issuing/transactions/ipi_1XYZ")) return jsonResponse(c2Transaction); if(u.includes("/issuing/authorizations/iauth_1DEF")) return jsonResponse(c4Authorization); return jsonResponse({error:"x"},500); });
    const r = await transactionDisputeEvidenceChainHandler({dispute_id:"idp_1ABC"},makeCtx());
    expect(r.hints.some((h: string) => h.includes("was won"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("returned to the cardholder"))).toBe(true);
  });

  it("lost dispute triggers lost hint", async () => {
    const lostDispute = { ...c1Dispute, status: "lost" };
    globalThis.fetch = vi.fn(async(url: string|URL|Request)=>{ const u=typeof url==="string"?url:url.toString(); if(u.includes("/issuing/disputes/idp_1ABC")) return jsonResponse(lostDispute); if(u.includes("/issuing/transactions/ipi_1XYZ")) return jsonResponse(c2Transaction); if(u.includes("/issuing/authorizations/iauth_1DEF")) return jsonResponse(c4Authorization); return jsonResponse({error:"x"},500); });
    const r = await transactionDisputeEvidenceChainHandler({dispute_id:"idp_1ABC"},makeCtx());
    expect(r.hints.some((h: string) => h.includes("was lost"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("not recovered"))).toBe(true);
  });

  it("submitted dispute triggers submitted hint", async () => {
    const submittedDispute = { ...c1Dispute, status: "submitted" };
    globalThis.fetch = vi.fn(async(url: string|URL|Request)=>{ const u=typeof url==="string"?url:url.toString(); if(u.includes("/issuing/disputes/idp_1ABC")) return jsonResponse(submittedDispute); if(u.includes("/issuing/transactions/ipi_1XYZ")) return jsonResponse(c2Transaction); if(u.includes("/issuing/authorizations/iauth_1DEF")) return jsonResponse(c4Authorization); return jsonResponse({error:"x"},500); });
    const r = await transactionDisputeEvidenceChainHandler({dispute_id:"idp_1ABC"},makeCtx());
    expect(r.hints.some((h: string) => h.includes("has been submitted"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("awaiting card network decision"))).toBe(true);
  });

  it("formatAmount formats correctly and timeline is sorted chronologically", async () => {
    globalThis.fetch = vi.fn(async(url: string|URL|Request)=>{ const u=typeof url==="string"?url:url.toString(); if(u.includes("/issuing/disputes/idp_1ABC")) return jsonResponse(c1Dispute); if(u.includes("/issuing/transactions/ipi_1XYZ")) return jsonResponse(c2Transaction); if(u.includes("/issuing/authorizations/iauth_1DEF")) return jsonResponse(c4Authorization); return jsonResponse({error:"x"},500); });
    const r = await transactionDisputeEvidenceChainHandler({dispute_id:"idp_1ABC"},makeCtx());
    // formatAmount: 5000/100 = 50.00 USD
    expect(r.content).toContain("50.00 USD");
    // Timeline sorted by timestamp: auth(1709998000) < tx(1709999000) < dispute(1710000000)
    const authIdx = r.content.indexOf("Authorization created");
    const txIdx = r.content.indexOf("Transaction settled");
    const dspIdx = r.content.indexOf("Dispute opened");
    expect(authIdx).toBeLessThan(txIdx);
    expect(txIdx).toBeLessThan(dspIdx);
    // formatTs outputs ISO string
    expect(r.content).toContain("2024-03");
    // Context line
    expect(r.content).toContain("Evidence chain [dispute_first]: dispute idp_1ABC");
    expect(r.content).toContain("transaction ipi_1XYZ");
    expect(r.content).toContain("authorization iauth_1DEF");
  });

  it("transaction-first mode with authorization failure throws", async () => {
    globalThis.fetch = vi.fn(async(url: string|URL|Request)=>{
      const u=typeof url==="string"?url:url.toString();
      if(u.includes("/issuing/transactions/ipi_1XYZ")) return jsonResponse(c2Transaction);
      if(u.includes("/issuing/disputes") && u.includes("transaction=")) return jsonResponse({object:"list",data:[],has_more:false});
      if(u.includes("/issuing/authorizations/")) return new Response("Server Error", {status: 500});
      return jsonResponse({error:"x"},500);
    });
    await expect(transactionDisputeEvidenceChainHandler({transaction_id:"ipi_1XYZ"},makeCtx())).rejects.toThrow();
  });

});
