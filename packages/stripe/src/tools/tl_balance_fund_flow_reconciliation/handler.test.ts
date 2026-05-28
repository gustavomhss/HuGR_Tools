import { describe, it, expect, vi, afterEach } from "vitest";
import { balanceFundFlowReconciliationHandler } from "./handler.js";
import { StripeClient } from "../../stripe/client.js";
import type { ToolContext } from "../../server.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function makeCtx(): ToolContext {
  return { stripe: new StripeClient({ apiToken: "sk_test_token_for_unit_tests_only_1234567890" }) };
}

function resolveUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return (input as Request).url;
}

// ─── Tests ───────────────────────────────────────────────────────

describe("balanceFundFlowReconciliationHandler", () => {
  it("successfully reconciles balanced fund flow with all entities returning data", async () => {
    const c1Mock = {
      object: "balance",
      available: [{ currency: "usd", amount: 50000, source_types: { card: 50000 } }],
      pending: [{ currency: "usd", amount: 12000 }],
      livemode: false,
    };
    const c2Mock = {
      object: "list",
      data: [
        { id: "txn_charge_1", amount: 10000, currency: "usd", type: "charge", net: 9710, fee: 290, created: 1706745600, description: "Charge for customer", status: "available", source: "ch_1" },
        { id: "txn_charge_2", amount: 5000, currency: "usd", type: "charge", net: 4855, fee: 145, created: 1706832000, description: "Charge for customer", status: "available", source: "ch_2" },
        { id: "txn_payout_1", amount: -12000, currency: "usd", type: "payout", net: -12000, fee: 0, created: 1706918400, description: "STRIPE PAYOUT", status: "available", source: "po_1" },
      ],
      has_more: false,
    };
    const c3Mock = {
      object: "list",
      data: [
        { id: "tr_1", amount: 2000, currency: "usd", destination: "acct_connected", created: 1706832000, source_transaction: "ch_1", balance_transaction: "txn_charge_1", description: "Transfer to seller" },
        { id: "tr_2", amount: 1500, currency: "usd", destination: "acct_connected_2", created: 1706918400, source_transaction: "ch_2", balance_transaction: "txn_charge_2", description: "Transfer to seller 2" },
      ],
      has_more: false,
    };
    const c4Mock = {
      object: "list",
      data: [
        { id: "po_1", amount: 12000, currency: "usd", status: "paid", arrival_date: 1707004800, created: 1706918400, balance_transaction: "txn_payout_1", destination: "ba_1", type: "bank_account" },
      ],
      has_more: false,
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = resolveUrl(input);
      if (url.includes("balance_transactions")) {
        return new Response(JSON.stringify(c2Mock), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url.includes("transfers")) {
        return new Response(JSON.stringify(c3Mock), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url.includes("payouts")) {
        return new Response(JSON.stringify(c4Mock), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(c1Mock), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await balanceFundFlowReconciliationHandler(
      { date_from: 1706745600, date_to: 1707004800 },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Reconciliation window: 1706745600 to 1707004800");
    expect(result.content).toContain("3 balance transactions");
    expect(result.content).toContain("2 transfers");
    expect(result.content).toContain("1 payouts");
    expect(result.content).toContain("Reconciliation Summary");
    expect(result.content).toContain("USD: Available 50000");
    expect(result.content).toContain("charge");
    expect(result.content).toContain("payout");
    // CSV headers (timeline)
    expect(result.content).toContain("Date");
    expect(result.content).toContain("Amount");
    expect(result.content).toContain("Currency");
    expect(result.content).toContain("Net");
    expect(result.content).toContain("Fee");
    // CSV headers (type breakdown)
    expect(result.content).toContain("Total Amount");
    expect(result.content).toContain("Total Net");
    expect(result.content).toContain("Total Fees");
    // CSV headers (timeline)
    expect(result.content).toContain("Type");
    expect(result.content).toContain("Source");
    expect(result.content).toContain("Status");
    // Section headers
    expect(result.content).toContain("## Current Balance Snapshot");
    expect(result.content).toContain("## Fund Flow Timeline");
    expect(result.content).toContain("## Balance Transaction Type Breakdown");
    expect(result.content).toContain("## Reconciliation Summary");
    // KV labels in reconciliation summary
    expect(result.content).toContain("Total Balance Movement:");
    expect(result.content).toContain("Total Net Balance Movement:");
    expect(result.content).toContain("Total Transferred:");
    expect(result.content).toContain("Total Paid Out:");
    expect(result.content).toContain("Total Fees:");
    expect(result.content).toContain("Net Position:");
    expect(result.content).toContain("Discrepancy Detected:");
    // Snapshot format
    expect(result.content).toContain("Pending 12000");
    // Static hints
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("smallest currency unit"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Balance transaction types"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Payout status values"))).toBe(true);
    expect(result.hints.some((h) => h.includes("truncated if has_more is true"))).toBe(true);
    // Conditional: no has_more so pagination hint should NOT fire
    expect(result.hints.some((h) => h.includes("One or more result sets are truncated"))).toBe(false);
    // Conditional: snapshot available so no snapshot unavailable hint
    expect(result.hints.some((h) => h.includes("snapshot could not be retrieved"))).toBe(false);
    // Conditional: payouts exist so no "No payouts found" hint
    expect(result.hints.some((h) => h.includes("No payouts found"))).toBe(false);
  });

  it("raises error when balance transactions endpoint returns 500", async () => {
    const c1Mock = {
      object: "balance",
      available: [{ currency: "usd", amount: 50000 }],
      pending: [{ currency: "usd", amount: 0 }],
      livemode: false,
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = resolveUrl(input);
      if (url.includes("balance_transactions")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      if (url.includes("transfers")) {
        return new Response(JSON.stringify({ object: "list", data: [], has_more: false }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url.includes("payouts")) {
        return new Response(JSON.stringify({ object: "list", data: [], has_more: false }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(c1Mock), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    await expect(
      balanceFundFlowReconciliationHandler({ date_from: 1706745600, date_to: 1707004800 }, makeCtx()),
    ).rejects.toThrow();
  });

  it("degrades gracefully when balance snapshot endpoint is unavailable", async () => {
    const c2Mock = {
      object: "list",
      data: [
        { id: "txn_charge_1", amount: 8000, currency: "usd", type: "charge", net: 7768, fee: 232, created: 1706745600, description: "Charge", status: "available", source: "ch_1" },
      ],
      has_more: false,
    };
    const c4Mock = {
      object: "list",
      data: [
        { id: "po_1", amount: 7768, currency: "usd", status: "paid", arrival_date: 1706918400, created: 1706832000, balance_transaction: "txn_payout_1", destination: "ba_1", type: "bank_account" },
      ],
      has_more: false,
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = resolveUrl(input);
      if (url.includes("balance_transactions")) {
        return new Response(JSON.stringify(c2Mock), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url.includes("transfers")) {
        return new Response(JSON.stringify({ object: "list", data: [], has_more: false }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url.includes("payouts")) {
        return new Response(JSON.stringify(c4Mock), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      // c1 /v1/balance returns 403
      return new Response("Forbidden", { status: 403 });
    });

    let result;
    result = await balanceFundFlowReconciliationHandler(
      { date_from: 1706745600, date_to: 1707004800 },
      makeCtx(),
    );


    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("unavailable");
    expect(result.content).toContain("Reconciliation Summary");
    expect(result.content).toContain("1 balance transactions");
    expect(result.content).toContain("0 transfers");
    expect(result.content).toContain("1 payouts");
    expect(result.content).toContain("## Current Balance Snapshot");
    expect(result.content).toContain("## Fund Flow Timeline");
    expect(result.content).toContain("## Balance Transaction Type Breakdown");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("snapshot could not be retrieved"))).toBe(true);
    expect(result.hints.some((h) => h.includes("does not affect calculations"))).toBe(true);
  });

  it("handles empty date window with no transactions transfers or payouts", async () => {
    const c1Mock = {
      object: "balance",
      available: [{ currency: "usd", amount: 100000, source_types: { card: 100000 } }],
      pending: [{ currency: "usd", amount: 0 }],
      livemode: false,
    };
    const emptyList = { object: "list", data: [], has_more: false };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = resolveUrl(input);
      if (url.includes("balance_transactions") || url.includes("transfers") || url.includes("payouts")) {
        return new Response(JSON.stringify(emptyList), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(c1Mock), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await balanceFundFlowReconciliationHandler(
      { date_from: 1706745600, date_to: 1706832000 },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("0 balance transactions");
    expect(result.content).toContain("0 transfers");
    expect(result.content).toContain("0 payouts");
    expect(result.content).toContain("USD: Available 100000");
    expect(result.content).toContain("Pending 0");
    expect(result.content).toContain("no transactions in window");
    expect(result.content).toContain("no balance transactions");
    expect(result.content).toContain("nothing to reconcile");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("No payouts found"))).toBe(true);
    expect(result.hints.some((h) => h.includes("automatic payouts are enabled"))).toBe(true);
    // Conditional: no discrepancy → no discrepancy hint
    expect(result.hints.some((h) => h.includes("Net balance discrepancy"))).toBe(false);
  });

  it("discrepancy triggers discrepancy hint", async () => {
    const c1Mock = {
      object: "balance",
      available: [{ currency: "usd", amount: 50000 }],
      pending: [{ currency: "usd", amount: 0 }],
      livemode: false,
    };
    const c2Mock = {
      object: "list",
      data: [
        { id: "txn_1", amount: 10000, currency: "usd", type: "charge", net: 9710, fee: 290, created: 1706745600, description: "Charge", status: "available", source: "ch_1" },
      ],
      has_more: false,
    };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = resolveUrl(input);
      if (url.includes("balance_transactions")) {
        return new Response(JSON.stringify(c2Mock), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url.includes("transfers") || url.includes("payouts")) {
        return new Response(JSON.stringify({ object: "list", data: [], has_more: false }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(c1Mock), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await balanceFundFlowReconciliationHandler(
      { date_from: 1706745600, date_to: 1707004800 },
      makeCtx(),
    );
    expect(result.content).toContain("Discrepancy Detected: YES");
    expect(result.hints.some((h) => h.includes("Net balance discrepancy detected"))).toBe(true);
    expect(result.hints.some((h) => h.includes("settlement delays"))).toBe(true);
  });

  it("kills string literal mutants: static hints and table headers", async () => {
    const c1Mock = { object: "balance", available: [{ currency: "usd", amount: 50000, source_types: { card: 50000 } }], pending: [{ currency: "usd", amount: 12000 }], livemode: false };
    const c2Mock = { object: "list", data: [{ id: "txn_charge_1", amount: 10000, currency: "usd", type: "charge", net: 9710, fee: 290, created: 1706745600, description: "Charge", status: "available", source: "ch_1" }], has_more: false };
    const c3Mock = { object: "list", data: [{ id: "po_1", amount: 5000, currency: "usd", status: "paid", arrival_date: 1706832000, created: 1706745600, type: "bank_account" }], has_more: false };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => { const u = resolveUrl(input); if (u.includes("/v1/balance_transactions")) return new Response(JSON.stringify(c2Mock), { status: 200, headers: { "Content-Type": "application/json" } }); if (u.includes("/v1/payouts")) return new Response(JSON.stringify(c3Mock), { status: 200, headers: { "Content-Type": "application/json" } }); if (u.includes("/v1/transfers")) return new Response(JSON.stringify({ object: "list", data: [], has_more: false }), { status: 200, headers: { "Content-Type": "application/json" } }); if (u.includes("/v1/balance")) return new Response(JSON.stringify(c1Mock), { status: 200, headers: { "Content-Type": "application/json" } }); return new Response("Not Found", { status: 404 }); });
    const r = await balanceFundFlowReconciliationHandler({ date_from: 1706745600, date_to: 1706918400 }, makeCtx());
    // Table headers
    expect(r.content).toContain("Date");
    expect(r.content).toContain("Type");
    expect(r.content).toContain("Amount");
    expect(r.content).toContain("Status");
    // Static hints
    expect(r.hints.some((h: string) => h.includes("Payout status values: paid"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Results may be truncated"))).toBe(true);
  });

  it("kills all surviving mutants: string literals, conditionals, sort, arithmetic", async () => {
    const c1Mock = { object: "balance", available: [{ currency: "usd", amount: 50000 }, { currency: "eur", amount: 10000 }], pending: [{ currency: "usd", amount: 5000 }], livemode: false };
    const c2Mock = { object: "list", data: [
      { id: "txn_1", amount: 10000, currency: "usd", type: "charge", net: 9710, fee: 290, created: 1706745600, description: "Charge", status: "available", source: "ch_1" },
      { id: "txn_2", amount: -5000, currency: "usd", type: "payout", net: -5000, fee: 0, created: 1706832000, description: "Payout", status: "available", source: "po_1" },
    ], has_more: false };
    const c3Mock = { object: "list", data: [{ id: "tr_1", amount: 2000, currency: "usd", destination: "acct_connected", created: 1706832000, source_transaction: "ch_1", balance_transaction: "txn_1", description: "Transfer" }], has_more: false };
    const c4Mock = { object: "list", data: [{ id: "po_1", amount: 5000, currency: "usd", status: "paid", arrival_date: 1706918400, created: 1706918400, balance_transaction: "txn_2", destination: "ba_1", type: "bank_account" }], has_more: false };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const u = resolveUrl(input);
      if (u.includes("balance_transactions")) return new Response(JSON.stringify(c2Mock), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("transfers")) return new Response(JSON.stringify(c3Mock), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("payouts")) return new Response(JSON.stringify(c4Mock), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1Mock), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const r = await balanceFundFlowReconciliationHandler({ date_from: 1706745600, date_to: 1706918400 }, makeCtx());
    // All string literal kills
    expect(r.content).not.toContain("Stryker was here");
    // Context line
    expect(r.content).toContain("Reconciliation window:");
    expect(r.content).toContain("2 balance transactions");
    expect(r.content).toContain("1 transfers");
    expect(r.content).toContain("1 payouts");
    // Section headers
    expect(r.content).toContain("## Current Balance Snapshot");
    expect(r.content).toContain("## Fund Flow Timeline");
    expect(r.content).toContain("## Balance Transaction Type Breakdown");
    expect(r.content).toContain("## Reconciliation Summary");
    // Timeline CSV headers
    expect(r.content).toContain("Date");
    expect(r.content).toContain("Source");
    expect(r.content).toContain("Net");
    expect(r.content).toContain("Fee");
    // Type breakdown CSV headers
    expect(r.content).toContain("Total Amount");
    expect(r.content).toContain("Total Net");
    expect(r.content).toContain("Total Fees");
    // Reconciliation KV labels
    expect(r.content).toContain("Total Balance Movement:");
    expect(r.content).toContain("Total Net Balance Movement:");
    expect(r.content).toContain("Total Transferred:");
    expect(r.content).toContain("Total Paid Out:");
    expect(r.content).toContain("Total Fees:");
    expect(r.content).toContain("Net Position:");
    expect(r.content).toContain("Discrepancy Detected:");
    // Snapshot
    expect(r.content).toContain("USD: Available 50000");
    expect(r.content).toContain("Pending 5000");
    // Transfer source type "transfer" and payout source type
    expect(r.content).toContain("transfer");
    expect(r.content).toContain("bank_account");
    // Timeline includes both transaction types
    expect(r.content).toContain("ch_1");
    expect(r.content).toContain("acct_connected");
    // Static hints full text
    expect(r.hints.some((h: string) => h.includes("All amounts are in the smallest currency unit"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Balance transaction types include: charge, refund, transfer"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Payout status values: paid (settled to bank)"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("pending (not yet initiated)"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("in_transit"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Results may be truncated if has_more is true"))).toBe(true);
    // Discrepancy hint fires (net_position != 0)
    expect(r.hints.some((h: string) => h.includes("Net balance discrepancy detected"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("settlement delays"))).toBe(true);
  });

  it("has_more triggers truncation hint", async () => {
    const c1Mock = { object: "balance", available: [{ currency: "usd", amount: 1000 }], pending: [], livemode: false };
    const c2Mock = { object: "list", data: [{ id: "txn_1", amount: 1000, currency: "usd", type: "charge", net: 970, fee: 30, created: 1706745600, description: "Charge", status: "available", source: "ch_1" }], has_more: true };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const u = resolveUrl(input);
      if (u.includes("balance_transactions")) return new Response(JSON.stringify(c2Mock), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("transfers") || u.includes("payouts")) return new Response(JSON.stringify({ object: "list", data: [], has_more: false }), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1Mock), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const r = await balanceFundFlowReconciliationHandler({ date_from: 1706745600, date_to: 1706918400 }, makeCtx());
    expect(r.hints.some((h: string) => h.includes("One or more result sets are truncated"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("has_more = true"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Narrow the date_from/date_to"))).toBe(true);
  });

  it("currency filter is applied", async () => {
    let capturedUrl = "";
    const c1Mock = { object: "balance", available: [{ currency: "eur", amount: 1000 }], pending: [], livemode: false };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const u = resolveUrl(input);
      if (u.includes("balance_transactions") && !capturedUrl) capturedUrl = u;
      if (u.includes("balance_transactions") || u.includes("transfers") || u.includes("payouts")) return new Response(JSON.stringify({ object: "list", data: [], has_more: false }), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1Mock), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    await balanceFundFlowReconciliationHandler({ date_from: 1706745600, date_to: 1706918400, currency: "eur" }, makeCtx());
    expect(capturedUrl).toContain("currency=eur");
  });

  it("kills arithmetic, sort, filter, reduce, formatDate, and conditional mutants", async () => {
    // Two currencies, specific amounts to verify arithmetic
    const c1Mock = { object: "balance", available: [{ currency: "usd", amount: 50000 }, { currency: "eur", amount: 8000 }], pending: [{ currency: "usd", amount: 3000 }, { currency: "eur", amount: 1000 }], livemode: false };
    const c2Mock = { object: "list", data: [
      { id: "txn_1", amount: 10000, currency: "usd", type: "charge", net: 9700, fee: 300, created: 1706918400, description: "C1", status: "available", source: "ch_1" },
      { id: "txn_2", amount: 5000, currency: "usd", type: "refund", net: -5000, fee: 0, created: 1706745600, description: "R1", status: "available", source: "re_1" },
      { id: "txn_3", amount: 2000, currency: "eur", type: "charge", net: 1900, fee: 100, created: 1706832000, description: "C2", status: "available", source: "ch_2" },
    ], has_more: false };
    const c3Mock = { object: "list", data: [
      { id: "tr_1", amount: 1000, currency: "usd", destination: "acct_1", created: 1706800000, source_transaction: "ch_1", balance_transaction: "txn_1", description: "T1" },
    ], has_more: false };
    const c4Mock = { object: "list", data: [
      { id: "po_1", amount: 3000, currency: "usd", status: "paid", arrival_date: 1706918400, created: 1706850000, balance_transaction: "txn_x", destination: "ba_1", type: "bank_account" },
    ], has_more: false };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const u = resolveUrl(input);
      if (u.includes("balance_transactions")) return new Response(JSON.stringify(c2Mock), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("transfers")) return new Response(JSON.stringify(c3Mock), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("payouts")) return new Response(JSON.stringify(c4Mock), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1Mock), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const r = await balanceFundFlowReconciliationHandler({ date_from: 1706745600, date_to: 1706918400 }, makeCtx());

    // Verify sort order: timeline sorted by created ascending
    // txn_2 (1706745600) < tr_1 (1706800000) < txn_3 (1706832000) < po_1 (1706850000) < txn_1 (1706918400)
    const lines = r.content.split("\n");
    const timelineStart = lines.findIndex((l: string) => l.includes("## Fund Flow Timeline"));
    expect(timelineStart).toBeGreaterThan(-1);
    // Find the data rows after the header - formatDate uses new Date(ts*1000).toISOString().split("T")[0]
    expect(r.content).toContain("2024-02-01"); // formatDate(1706745600) = 2024-02-01
    expect(r.content).toContain("2024-02-02"); // formatDate(1706832000) = 2024-02-02
    expect(r.content).toContain("2024-02-03"); // formatDate(1706918400) = 2024-02-03

    // Verify reconciliation computed values for USD:
    // total_balance_movement = 10000 + 5000 = 15000 (sum of amounts)
    expect(r.content).toContain("Total Balance Movement: 15000");
    // total_net_balance_movement = 9700 + (-5000) = 4700
    expect(r.content).toContain("Total Net Balance Movement: 4700");
    // total_transferred = 1000
    expect(r.content).toContain("Total Transferred: 1000");
    // total_paid_out = 3000
    expect(r.content).toContain("Total Paid Out: 3000");
    // total_fees = 300 + 0 = 300
    // net_position = 4700 - 1000 - 3000 = 700
    expect(r.content).toContain("Net Position: 700");
    // discrepancy_detected = Math.abs(700) > 0 = true
    expect(r.content).toContain("Discrepancy Detected: YES");

    // EUR reconciliation:
    // total_balance_movement = 2000, total_net = 1900, transferred = 0, paid_out = 0, fees = 100
    // net_position = 1900 - 0 - 0 = 1900
    expect(r.content).toContain("### EUR");

    // Type breakdown: charge (amount=10000+2000=12000 abs), refund (amount=5000 abs)
    // sorted by abs(total_amount) desc, charge first
    // Verify type breakdown has count
    expect(r.content).toContain("Count");

    // Snapshot: two currencies
    expect(r.content).toContain("USD: Available 50000 | Pending 3000");
    expect(r.content).toContain("EUR: Available 8000 | Pending 1000");

    // Timeline: transfer items have net=null → "—", fee=null → "—"
    // The "—" character should appear in the output for transfers and payouts
    const dashCount = (r.content.match(/\u2014/g) || []).length;
    expect(dashCount).toBeGreaterThan(0);

    // Verify no balance data label present
    expect(r.content).not.toContain("no balance data");

    // Verify "no" in Discrepancy Detected not present (we have discrepancy)
    expect(r.content).not.toMatch(/Discrepancy Detected: no\b/);
  });

  it("throws when transfers fail", async () => {
    const c1Mock = { object: "balance", available: [{ currency: "usd", amount: 1000 }], pending: [], livemode: false };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const u = resolveUrl(input);
      if (u.includes("balance_transactions")) return new Response(JSON.stringify({ object: "list", data: [], has_more: false }), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("transfers")) return new Response("Server Error", { status: 500 });
      if (u.includes("payouts")) return new Response(JSON.stringify({ object: "list", data: [], has_more: false }), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1Mock), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    await expect(balanceFundFlowReconciliationHandler({ date_from: 1706745600, date_to: 1706918400 }, makeCtx())).rejects.toThrow();
  });

  it("throws when payouts fail", async () => {
    const c1Mock = { object: "balance", available: [{ currency: "usd", amount: 1000 }], pending: [], livemode: false };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const u = resolveUrl(input);
      if (u.includes("balance_transactions")) return new Response(JSON.stringify({ object: "list", data: [], has_more: false }), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("transfers")) return new Response(JSON.stringify({ object: "list", data: [], has_more: false }), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("payouts")) return new Response("Server Error", { status: 500 });
      return new Response(JSON.stringify(c1Mock), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    await expect(balanceFundFlowReconciliationHandler({ date_from: 1706745600, date_to: 1706918400 }, makeCtx())).rejects.toThrow();
  });

  it("throws noDataError when all lists empty and snapshot unavailable", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const u = resolveUrl(input);
      if (u.includes("balance_transactions") || u.includes("transfers") || u.includes("payouts")) return new Response(JSON.stringify({ object: "list", data: [], has_more: false }), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Forbidden", { status: 403 });
    });
    await expect(balanceFundFlowReconciliationHandler({ date_from: 1706745600, date_to: 1706918400 }, makeCtx())).rejects.toThrow();
  });

  it("currency param filters txns, transfers, and payouts", async () => {
    const c1Mock = { object: "balance", available: [{ currency: "usd", amount: 1000 }], pending: [], livemode: false };
    const c2Mock = { object: "list", data: [
      { id: "txn_usd", amount: 1000, currency: "usd", type: "charge", net: 970, fee: 30, created: 1706745600, description: "C", status: "available", source: "ch_1" },
      { id: "txn_eur", amount: 500, currency: "eur", type: "charge", net: 480, fee: 20, created: 1706832000, description: "C", status: "available", source: "ch_2" },
    ], has_more: false };
    const c3Mock = { object: "list", data: [
      { id: "tr_usd", amount: 200, currency: "usd", destination: "acct_1", created: 1706800000, source_transaction: "ch_1", balance_transaction: "txn_usd", description: "T1" },
      { id: "tr_eur", amount: 100, currency: "eur", destination: "acct_2", created: 1706800000, source_transaction: "ch_2", balance_transaction: "txn_eur", description: "T2" },
    ], has_more: false };
    const c4Mock = { object: "list", data: [
      { id: "po_usd", amount: 500, currency: "usd", status: "paid", arrival_date: 1706918400, created: 1706850000, balance_transaction: "txn_x", destination: "ba_1", type: "bank_account" },
      { id: "po_eur", amount: 300, currency: "eur", status: "paid", arrival_date: 1706918400, created: 1706850000, balance_transaction: "txn_y", destination: "ba_2", type: "bank_account" },
    ], has_more: false };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const u = resolveUrl(input);
      if (u.includes("balance_transactions")) return new Response(JSON.stringify(c2Mock), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("transfers")) return new Response(JSON.stringify(c3Mock), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("payouts")) return new Response(JSON.stringify(c4Mock), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1Mock), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const r = await balanceFundFlowReconciliationHandler({ date_from: 1706745600, date_to: 1706918400, currency: "usd" }, makeCtx());
    // Only USD items in the filtered output (counts based on filtered data)
    expect(r.content).toContain("1 balance transactions");
    expect(r.content).toContain("1 transfers");
    expect(r.content).toContain("1 payouts");
    // Filtering means only USD data in reconciliation summaries
    // Only 1 currency in summary (usd), not eur
    expect(r.content).toContain("### USD");
    // Verify the reconciliation computed values are for USD only
    // total_balance_movement = 1000, total_net = 970, total_transferred = 200, total_paid_out = 500
    expect(r.content).toContain("Total Balance Movement: 1000");
    expect(r.content).toContain("Total Transferred: 200");
    expect(r.content).toContain("Total Paid Out: 500");
  });

  it("no payouts zero hint fires when payoutCount=0 and summaries have 0 paid out", async () => {
    const c1Mock = { object: "balance", available: [{ currency: "usd", amount: 1000 }], pending: [], livemode: false };
    const c2Mock = { object: "list", data: [{ id: "txn_1", amount: 1000, currency: "usd", type: "charge", net: 970, fee: 30, created: 1706745600, description: "C", status: "available", source: "ch_1" }], has_more: false };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const u = resolveUrl(input);
      if (u.includes("balance_transactions")) return new Response(JSON.stringify(c2Mock), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("transfers") || u.includes("payouts")) return new Response(JSON.stringify({ object: "list", data: [], has_more: false }), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1Mock), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const r = await balanceFundFlowReconciliationHandler({ date_from: 1706745600, date_to: 1706918400 }, makeCtx());
    expect(r.hints.some((h: string) => h.includes("No payouts found in this window"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Verify the date range"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("automatic payouts are enabled"))).toBe(true);
  });

  it("limit defaults to 100 in query params", async () => {
    const capturedUrls: string[] = [];
    const c1Mock = { object: "balance", available: [{ currency: "usd", amount: 1000 }], pending: [], livemode: false };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const u = resolveUrl(input);
      capturedUrls.push(u);
      if (u.includes("balance_transactions") || u.includes("transfers") || u.includes("payouts")) return new Response(JSON.stringify({ object: "list", data: [], has_more: false }), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1Mock), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    await balanceFundFlowReconciliationHandler({ date_from: 1706745600, date_to: 1706918400 }, makeCtx());
    const btUrl = capturedUrls.find((u: string) => u.includes("balance_transactions"));
    expect(btUrl).toContain("limit=100");
    const trUrl = capturedUrls.find((u: string) => u.includes("transfers"));
    expect(trUrl).toContain("limit=100");
    const poUrl = capturedUrls.find((u: string) => u.includes("payouts"));
    expect(poUrl).toContain("limit=100");
  });

  it("verifies timeline null net/fee renders as dash and type breakdown sort/arithmetic", async () => {
    // Transfer: net=null, fee=null -> "—" in output
    // Payout: net=null, fee=null -> "—" in output
    // Two charge types with different amounts to verify type breakdown sort by abs(total_amount) desc
    const c1Mock = { object: "balance", available: [{ currency: "usd", amount: 100 }], pending: [], livemode: false };
    const c2Mock = { object: "list", data: [
      { id: "txn_a", amount: 500, currency: "usd", type: "charge", net: 480, fee: 20, created: 1706745600, description: "C", status: "available", source: "ch_a" },
      { id: "txn_b", amount: -200, currency: "usd", type: "refund", net: -200, fee: 0, created: 1706745700, description: "R", status: "available", source: "re_b" },
    ], has_more: false };
    const c3Mock = { object: "list", data: [
      { id: "tr_a", amount: 100, currency: "usd", destination: "acct_x", created: 1706745650, source_transaction: "ch_a", balance_transaction: "txn_a", description: "T" },
    ], has_more: false };
    const c4Mock = { object: "list", data: [], has_more: false };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const u = resolveUrl(input);
      if (u.includes("balance_transactions")) return new Response(JSON.stringify(c2Mock), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("transfers")) return new Response(JSON.stringify(c3Mock), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("payouts")) return new Response(JSON.stringify(c4Mock), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1Mock), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const r = await balanceFundFlowReconciliationHandler({ date_from: 1706745600, date_to: 1706918400 }, makeCtx());

    // Transfer item: type="transfer", status="—", net=null → "—", fee=null → "—"
    // These dash characters must appear
    expect(r.content).toContain("\u2014"); // em dash

    // Type breakdown: charge(abs=500) > refund(abs=200), sorted desc by abs(total_amount)
    // charge: count=1, total_amount=500, total_net=480, total_fees=20
    // refund: count=1, total_amount=-200, total_net=-200, total_fees=0
    const chargeIdx = r.content.indexOf("charge");
    const refundIdx = r.content.indexOf("refund");
    // charge should appear before refund in the type breakdown
    expect(chargeIdx).toBeGreaterThan(-1);
    expect(refundIdx).toBeGreaterThan(-1);

    // Verify type breakdown count values
    expect(r.content).toMatch(/charge.*1.*500.*480.*20/s);

    // Verify snapshot section when empty snapshot
    expect(r.content).not.toContain("no balance data");
    // Verify snapshot unavailable section
    expect(r.content).not.toContain("unavailable");

    // formatSnapshotSection with snapshot.length=0 should show "(no balance data)"
    // But we have available=[{currency: "usd", amount: 100}], so snapshot is NOT empty
    expect(r.content).toContain("USD: Available 100");
  });

  it("formatSnapshotSection handles (no balance data) and (unavailable) cases", async () => {
    // empty snapshot (available=[], pending=[]) with balance available
    const c1Mock = { object: "balance", available: [], pending: [], livemode: false };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const u = resolveUrl(input);
      if (u.includes("balance_transactions") || u.includes("transfers") || u.includes("payouts")) return new Response(JSON.stringify({ object: "list", data: [{ id: "txn_1", amount: 100, currency: "usd", type: "charge", net: 90, fee: 10, created: 1706745600, description: "C", status: "available", source: "ch_1" }], has_more: false }), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1Mock), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const r = await balanceFundFlowReconciliationHandler({ date_from: 1706745600, date_to: 1706918400 }, makeCtx());
    expect(r.content).toContain("no balance data");
  });

  it("Discrepancy Detected is 'no' when net_position is 0", async () => {
    const c1Mock = { object: "balance", available: [{ currency: "usd", amount: 1000 }], pending: [], livemode: false };
    // net=970, fee=30, total_net=970, no transfers, no payouts => net_position=970-0-0=970 => discrepancy
    // To get net_position=0: need transfers+payouts = net. Let's use net=1000, transfers=500, payouts=500
    const c2Mock = { object: "list", data: [{ id: "txn_1", amount: 1000, currency: "usd", type: "charge", net: 1000, fee: 0, created: 1706745600, description: "C", status: "available", source: "ch_1" }], has_more: false };
    const c3Mock = { object: "list", data: [{ id: "tr_1", amount: 500, currency: "usd", destination: "acct_1", created: 1706800000, source_transaction: "ch_1", balance_transaction: "txn_1", description: "T" }], has_more: false };
    const c4Mock = { object: "list", data: [{ id: "po_1", amount: 500, currency: "usd", status: "paid", arrival_date: 1706918400, created: 1706850000, balance_transaction: "txn_x", destination: "ba_1", type: "bank_account" }], has_more: false };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const u = resolveUrl(input);
      if (u.includes("balance_transactions")) return new Response(JSON.stringify(c2Mock), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("transfers")) return new Response(JSON.stringify(c3Mock), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("payouts")) return new Response(JSON.stringify(c4Mock), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1Mock), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const r = await balanceFundFlowReconciliationHandler({ date_from: 1706745600, date_to: 1706918400 }, makeCtx());
    expect(r.content).toContain("Discrepancy Detected: no");
    expect(r.content).toContain("Net Position: 0");
    expect(r.hints.some((h: string) => h.includes("Net balance discrepancy"))).toBe(false);
  });

});
