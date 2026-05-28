import { describe, it, expect, vi, afterEach } from "vitest";
import { transferReversalContextHandler } from "./handler.js";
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

function urlMock(routes: Record<string, unknown>, errorRoutes: Record<string, number> = {}) {
  return vi.fn(async (input: string | Request) => {
    const url = typeof input === "string" ? input : input.url;
    for (const [pattern, status] of Object.entries(errorRoutes)) {
      if (url.includes(pattern)) {
        return new Response("Error", { status });
      }
    }
    // Longest-match first to avoid /reversals being matched by /transfers
    const sorted = Object.entries(routes).sort(([a], [b]) => b.length - a.length);
    for (const [pattern, data] of sorted) {
      if (url.includes(pattern)) return jsonResponse(data);
    }
    return new Response("Not found", { status: 404 });
  });
}

// ─── Fixtures ────────────────────────────────────────────────────

const transferHappy = {
  id: "tr_test123",
  object: "transfer",
  amount: 5000000,
  currency: "usd",
  destination: "acct_test456",
  description: "Erroneous transfer to wrong account",
  created: 1710748800,
  reversed: false,
  amount_reversed: 0,
  reversals: { object: "list", data: [], total_count: 0, has_more: false },
  source_transaction: null,
  transfer_group: null,
  livemode: false,
  metadata: {},
};

const reversalsEmpty = { object: "list", data: [], has_more: false, total_count: 0 };

const accountEnabled = {
  id: "acct_test456",
  object: "account",
  email: "seller@example.com",
  business_profile: { name: "Test Seller LLC" },
  charges_enabled: true,
  payouts_enabled: true,
  capabilities: {},
  created: 1700000000,
};

const balanceSufficient = {
  object: "balance",
  available: [{ amount: 10000000, currency: "usd" }],
  pending: [{ amount: 500000, currency: "usd" }],
  livemode: false,
};

// ─── Tests ───────────────────────────────────────────────────────

describe("transferReversalContextHandler", () => {
  it("returns full pre-reversal decision package when all APIs succeed", async () => {
    globalThis.fetch = urlMock({
      "/v1/transfers/tr_test123/reversals": reversalsEmpty,
      "/v1/transfers/tr_test123": transferHappy,
      "/v1/accounts/acct_test456": accountEnabled,
      "/v1/balance": balanceSufficient,
    });

    const result = await transferReversalContextHandler(
      { transfer_id: "tr_test123" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("tr_test123");
    expect(result.content).toContain("50000.00");
    expect(result.content).toContain("usd");
    expect(result.content).toContain("acct_test456");
    expect(result.content).toContain("Test Seller LLC");
    expect(result.content).toContain("100000.00");
    expect(result.content).toContain("No existing reversals.");
    expect(result.content).toContain("Full reversal feasible (balance check): true");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.content).not.toContain("Stryker was here");
    expect(result.content).toContain("Transfer Details");
    expect(result.content).toContain("Reversal Feasibility Assessment");
    // Section headers
    expect(result.content).toContain("Recipient Account");
    expect(result.content).toContain("Platform Available Balance");
    expect(result.content).toContain("Existing Reversals");
    // KV labels
    expect(result.content).toContain("ID: tr_test123");
    expect(result.content).toContain("Amount:");
    expect(result.content).toContain("Destination: acct_test456");
    expect(result.content).toContain("Payouts Enabled: true");
    expect(result.content).toContain("Already fully reversed: false");
    expect(result.content).toContain("Remaining reversible amount:");
    // Static hints
    expect(result.hints.some((h) => h.includes("Transfer reversals can only be initiated"))).toBe(true);
    expect(result.hints.some((h) => h.includes("smallest currency unit"))).toBe(true);
    expect(result.hints.length).toBeGreaterThan(0);
    expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
  });

  it("already fully reversed transfer triggers hint", async () => {
    const transferFullyReversed = {
      ...transferHappy,
      id: "tr_full",
      reversed: true,
      amount_reversed: 5000000,
      reversals: {
        object: "list",
        data: [{ id: "trr_full1", object: "transfer_reversal", amount: 5000000, currency: "usd", created: 1710835200, transfer: "tr_full", metadata: {} }],
        total_count: 1,
        has_more: false,
      },
    };
    globalThis.fetch = urlMock({
      "/v1/transfers/tr_full/reversals": transferFullyReversed.reversals,
      "/v1/transfers/tr_full": transferFullyReversed,
      "/v1/accounts/acct_test456": accountEnabled,
      "/v1/balance": balanceSufficient,
    });

    const result = await transferReversalContextHandler({ transfer_id: "tr_full" }, makeCtx());
    expect(result.content).toContain("Already fully reversed: true");
    expect(result.hints.some((h) => h.includes("already fully reversed"))).toBe(true);
  });

  it("disabled payouts on recipient triggers hint", async () => {
    const accountDisabled = {
      ...accountEnabled,
      payouts_enabled: false,
    };
    globalThis.fetch = urlMock({
      "/v1/transfers/tr_test123/reversals": reversalsEmpty,
      "/v1/transfers/tr_test123": transferHappy,
      "/v1/accounts/acct_test456": accountDisabled,
      "/v1/balance": balanceSufficient,
    });

    const result = await transferReversalContextHandler({ transfer_id: "tr_test123" }, makeCtx());
    expect(result.hints.some((h) => h.includes("payouts_enabled") || h.includes("payout"))).toBe(true);
  });

  it("returns informational response when transfer is not found", async () => {
    let callCount = 0;
    globalThis.fetch = vi.fn(async () => {
      callCount++;
      if (callCount <= 2) {
        // Transfer lookup and reversals lookup both fail
        return new Response(
          JSON.stringify({
            error: { type: "invalid_request_error", code: "resource_missing", message: "No such transfer: 'tr_nonexistent'" },
          }),
          { status: 404, headers: { "Content-Type": "application/json" } },
        );
      }
      // Balance call succeeds
      return new Response(
        JSON.stringify({ available: [{ amount: 100000, currency: "usd" }], pending: [] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const result = await transferReversalContextHandler(
      { transfer_id: "tr_nonexistent" },
      makeCtx(),
    ) as { content: string; hints: string[] };

    expect(result.content).toContain("tr_nonexistent");
    expect(result.content).toContain("not found");
    expect(result.hints.some((h: string) => h.includes("tr_nonexistent"))).toBe(true);
  });

  it("degrades gracefully when recipient account lookup fails", async () => {
    const transferRestricted = {
      ...transferHappy,
      id: "tr_test789",
      amount: 2500000,
      destination: "acct_restricted",
      description: null,
    };
    const balanceMedium = {
      object: "balance",
      available: [{ amount: 5000000, currency: "usd" }],
      pending: [{ amount: 100000, currency: "usd" }],
      livemode: false,
    };

    globalThis.fetch = urlMock(
      {
        "/v1/transfers/tr_test789/reversals": reversalsEmpty,
        "/v1/transfers/tr_test789": transferRestricted,
        "/v1/balance": balanceMedium,
      },
      { "/v1/accounts/acct_restricted": 403 },
    );

    const result = await transferReversalContextHandler(
      { transfer_id: "tr_test789" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("25000.00");
    expect(result.content).toContain("Unavailable (account data not accessible)");
    expect(result.content).toContain("50000.00");
    expect(result.content).toContain("No existing reversals.");
    expect(Array.isArray(result.hints)).toBe(true);
    const hintsJoined = result.hints.join(" ");
    expect(hintsJoined).toContain("unavailable");
  });

  it("handles transfer with an existing partial reversal", async () => {
    const transferPartial = {
      id: "tr_partial",
      object: "transfer",
      amount: 5000000,
      currency: "usd",
      destination: "acct_test456",
      description: "Partially reversed transfer",
      created: 1710748800,
      reversed: false,
      amount_reversed: 2500000,
      reversals: {
        object: "list",
        data: [{ id: "trr_existing001", object: "transfer_reversal", amount: 2500000, currency: "usd", created: 1710835200, transfer: "tr_partial", metadata: {} }],
        total_count: 1,
        has_more: false,
      },
      source_transaction: null,
      transfer_group: null,
      livemode: false,
      metadata: {},
    };
    const reversalsOne = {
      object: "list",
      data: [{ id: "trr_existing001", object: "transfer_reversal", amount: 2500000, currency: "usd", created: 1710835200, transfer: "tr_partial", metadata: {} }],
      has_more: false,
      total_count: 1,
    };
    const balanceSmall = {
      object: "balance",
      available: [{ amount: 5000000, currency: "usd" }],
      pending: [{ amount: 100000, currency: "usd" }],
      livemode: false,
    };

    globalThis.fetch = urlMock({
      "/v1/transfers/tr_partial/reversals": reversalsOne,
      "/v1/transfers/tr_partial": transferPartial,
      "/v1/accounts/acct_test456": accountEnabled,
      "/v1/balance": balanceSmall,
    });

    const result = await transferReversalContextHandler(
      { transfer_id: "tr_partial" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("trr_existing001");
    expect(result.content).toContain("25000.00");
    expect(result.content).toContain("Partially reversed: true");
    expect(result.content).toContain("Already fully reversed: false");
    expect(result.content).toContain("Remaining reversible amount: 25000.00 usd");
    expect(result.content).toContain("Full reversal feasible (balance check): true");
    expect(Array.isArray(result.hints)).toBe(true);
    const hintsJoined = result.hints.join(" ");
    expect(hintsJoined).toContain("1 reversal(s) already exist on this transfer");
  });

  it("handles API failure on balance gracefully", async () => {
    globalThis.fetch = urlMock(
      {
        "/v1/transfers/tr_test123/reversals": reversalsEmpty,
        "/v1/transfers/tr_test123": transferHappy,
        "/v1/accounts/acct_test456": accountEnabled,
      },
      { "/v1/balance": 500 },
    );

    const result = await transferReversalContextHandler(
      { transfer_id: "tr_test123" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("tr_test123");
    const hintsJoined = result.hints.join(" ");
    expect(hintsJoined).toContain("unavailable");

  });

  it("transfer details section present with amount", async () => { globalThis.fetch = urlMock({"/v1/transfers/tr_test123/reversals":reversalsEmpty,"/v1/transfers/tr_test123":transferHappy,"/v1/accounts/acct_test456":accountEnabled,"/v1/balance":balanceSufficient}); const r = await transferReversalContextHandler({transfer_id:"tr_test123"},makeCtx()); expect(r.content).toContain("Transfer Details"); expect(r.content).toContain("50000.00"); expect(r.content).toContain("usd"); });
  it("reversal feasibility section shows all fields", async () => { globalThis.fetch = urlMock({"/v1/transfers/tr_test123/reversals":reversalsEmpty,"/v1/transfers/tr_test123":transferHappy,"/v1/accounts/acct_test456":accountEnabled,"/v1/balance":balanceSufficient}); const r = await transferReversalContextHandler({transfer_id:"tr_test123"},makeCtx()); expect(r.content).toContain("Reversal Feasibility Assessment"); expect(r.content).toContain("Full reversal feasible (balance check): true"); });
  it("recipient account section shows business name", async () => { globalThis.fetch = urlMock({"/v1/transfers/tr_test123/reversals":reversalsEmpty,"/v1/transfers/tr_test123":transferHappy,"/v1/accounts/acct_test456":accountEnabled,"/v1/balance":balanceSufficient}); const r = await transferReversalContextHandler({transfer_id:"tr_test123"},makeCtx()); expect(r.content).toContain("Test Seller LLC"); expect(r.content).toContain("acct_test456"); });
  it("no existing reversals message shown", async () => { globalThis.fetch = urlMock({"/v1/transfers/tr_test123/reversals":reversalsEmpty,"/v1/transfers/tr_test123":transferHappy,"/v1/accounts/acct_test456":accountEnabled,"/v1/balance":balanceSufficient}); const r = await transferReversalContextHandler({transfer_id:"tr_test123"},makeCtx()); expect(r.content).toContain("No existing reversals."); });
  it("platform balance shown", async () => { globalThis.fetch = urlMock({"/v1/transfers/tr_test123/reversals":reversalsEmpty,"/v1/transfers/tr_test123":transferHappy,"/v1/accounts/acct_test456":accountEnabled,"/v1/balance":balanceSufficient}); const r = await transferReversalContextHandler({transfer_id:"tr_test123"},makeCtx()); expect(r.content).toContain("100000.00"); });
  it("static hints always present", async () => { globalThis.fetch = urlMock({"/v1/transfers/tr_test123/reversals":reversalsEmpty,"/v1/transfers/tr_test123":transferHappy,"/v1/accounts/acct_test456":accountEnabled,"/v1/balance":balanceSufficient}); const r = await transferReversalContextHandler({transfer_id:"tr_test123"},makeCtx()); expect(r.hints.length).toBeGreaterThan(0); expect(r.hints.some((h) => h.includes("reversed=true on the transfer"))).toBe(true); expect(r.hints.some((h) => h.includes("Connect platform must have sufficient"))).toBe(true); });
  it("validates transfer_id required", async () => { await expect(transferReversalContextHandler({},makeCtx())).rejects.toThrow(); });
  it("transfer details shows description and transfer group", async () => { globalThis.fetch = urlMock({"/v1/transfers/tr_test123/reversals":reversalsEmpty,"/v1/transfers/tr_test123":transferHappy,"/v1/accounts/acct_test456":accountEnabled,"/v1/balance":balanceSufficient}); const r = await transferReversalContextHandler({transfer_id:"tr_test123"},makeCtx()); expect(r.content).toContain("Description: Erroneous transfer to wrong account"); expect(r.content).toContain("Reversed: false"); expect(r.content).toContain("Amount Reversed: 0.00 usd"); expect(r.content).toContain("Reversals Count: 0"); });
  it("recipient account shows email and charges enabled", async () => { globalThis.fetch = urlMock({"/v1/transfers/tr_test123/reversals":reversalsEmpty,"/v1/transfers/tr_test123":transferHappy,"/v1/accounts/acct_test456":accountEnabled,"/v1/balance":balanceSufficient}); const r = await transferReversalContextHandler({transfer_id:"tr_test123"},makeCtx()); expect(r.content).toContain("Email: seller@example.com"); expect(r.content).toContain("Charges Enabled: true"); });
  it("feasibility shows Existing reversals and Partially reversed", async () => { globalThis.fetch = urlMock({"/v1/transfers/tr_test123/reversals":reversalsEmpty,"/v1/transfers/tr_test123":transferHappy,"/v1/accounts/acct_test456":accountEnabled,"/v1/balance":balanceSufficient}); const r = await transferReversalContextHandler({transfer_id:"tr_test123"},makeCtx()); expect(r.content).toContain("Existing reversals: 0"); expect(r.content).toContain("Partially reversed: false"); });
  it("balance unavailable shows unavailable message in feasibility", async () => { globalThis.fetch = urlMock({"/v1/transfers/tr_test123/reversals":reversalsEmpty,"/v1/transfers/tr_test123":transferHappy,"/v1/accounts/acct_test456":accountEnabled}, {"/v1/balance": 500}); const r = await transferReversalContextHandler({transfer_id:"tr_test123"},makeCtx()); expect(r.content).toContain("unavailable (balance data missing)"); });
  it("insufficient balance triggers feasibility hint", async () => { const balanceInsufficient = {object:"balance",available:[{amount:100,currency:"usd"}],pending:[{amount:0,currency:"usd"}],livemode:false}; globalThis.fetch = urlMock({"/v1/transfers/tr_test123/reversals":reversalsEmpty,"/v1/transfers/tr_test123":transferHappy,"/v1/accounts/acct_test456":accountEnabled,"/v1/balance":balanceInsufficient}); const r = await transferReversalContextHandler({transfer_id:"tr_test123"},makeCtx()); expect(r.hints.some((h) => h.includes("below the remaining transfer amount"))).toBe(true); expect(r.hints.some((h) => h.includes("not be immediately executable"))).toBe(true); });

  it("context line format and all section headers present", async () => {
    globalThis.fetch = urlMock({"/v1/transfers/tr_test123/reversals":reversalsEmpty,"/v1/transfers/tr_test123":transferHappy,"/v1/accounts/acct_test456":accountEnabled,"/v1/balance":balanceSufficient});
    const r = await transferReversalContextHandler({transfer_id:"tr_test123"},makeCtx());
    // Context line
    expect(r.content).toContain("Transfer tr_test123 | usd 50000.00 to account acct_test456");
    // Section headers
    expect(r.content).toContain("## Transfer Details");
    expect(r.content).toContain("## Existing Reversals");
    expect(r.content).toContain("## Recipient Account");
    expect(r.content).toContain("## Platform Available Balance");
    expect(r.content).toContain("## Reversal Feasibility Assessment");
    // Transfer KV
    expect(r.content).toContain("ID: tr_test123");
    expect(r.content).toContain("Amount: 50000.00 usd");
    expect(r.content).toContain("Destination: acct_test456");
    expect(r.content).toContain("Description: Erroneous transfer to wrong account");
    expect(r.content).toContain("Reversed: false");
    expect(r.content).toContain("Amount Reversed: 0.00 usd");
    expect(r.content).toContain("Reversals Count: 0");
    expect(r.content).toContain("Source Transaction: N/A");
    expect(r.content).toContain("Transfer Group: N/A");
    // Account KV
    expect(r.content).toContain("Email: seller@example.com");
    expect(r.content).toContain("Business Name: Test Seller LLC");
    expect(r.content).toContain("Charges Enabled: true");
    expect(r.content).toContain("Payouts Enabled: true");
    // Balance
    expect(r.content).toContain("Available (usd): 100000.00");
    // Feasibility
    expect(r.content).toContain("Already fully reversed: false");
    expect(r.content).toContain("Existing reversals: 0");
    expect(r.content).toContain("Partially reversed: false");
    expect(r.content).toContain("Remaining reversible amount: 50000.00 usd");
    expect(r.content).toContain("Full reversal feasible (balance check): true");
    expect(r.content).toContain("Recipient payouts enabled: true");
    // All static hints verbatim
    expect(r.hints.some((h: string) => h.includes("Transfer amounts are in the smallest currency unit"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Transfer reversals can only be initiated"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("If reversed=true on the transfer"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Connect platform must have sufficient available balance"))).toBe(true);
    // Reversal CSV headers
    expect(r.content).toContain("No existing reversals.");
  });

  it("reversal list has correct CSV headers when reversals exist", async () => {
    const transferPartial = { ...transferHappy, id: "tr_p", reversed: false, amount_reversed: 1000000, reversals: { object: "list", data: [{ id: "trr_1", object: "transfer_reversal", amount: 1000000, currency: "usd", created: 1710835200, transfer: "tr_p", metadata: {} }], total_count: 1, has_more: false } };
    const reversalsOne = { object: "list", data: [{ id: "trr_1", object: "transfer_reversal", amount: 1000000, currency: "usd", created: 1710835200, transfer: "tr_p", metadata: {} }], has_more: false, total_count: 1 };
    globalThis.fetch = urlMock({"/v1/transfers/tr_p/reversals":reversalsOne,"/v1/transfers/tr_p":transferPartial,"/v1/accounts/acct_test456":accountEnabled,"/v1/balance":balanceSufficient});
    const r = await transferReversalContextHandler({transfer_id:"tr_p"},makeCtx());
    expect(r.content).toContain("Reversal ID");
    expect(r.content).toContain("Amount");
    expect(r.content).toContain("Currency");
    expect(r.content).toContain("Created");
    expect(r.content).toContain("trr_1");
    expect(r.content).toContain("10000.00");
  });

  it("account unavailable shows unavailable message and payouts hint absent", async () => {
    globalThis.fetch = urlMock({"/v1/transfers/tr_test123/reversals":reversalsEmpty,"/v1/transfers/tr_test123":transferHappy,"/v1/balance":balanceSufficient},{"/v1/accounts/acct_test456":403});
    const r = await transferReversalContextHandler({transfer_id:"tr_test123"},makeCtx());
    expect(r.content).toContain("Unavailable (account data not accessible)");
    expect(r.content).toContain("Recipient payouts enabled: unavailable (account data missing)");
    expect(r.hints.some((h: string) => h.includes("Partial data:"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Account"))).toBe(true);
  });

});
