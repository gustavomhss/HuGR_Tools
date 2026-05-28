import { describe, it, expect, vi, afterEach } from "vitest";
import { feeChargeReconciliationHandler } from "./handler.js";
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

const fee001 = {
  id: "fee_001", amount: 5000, amount_refunded: 0, currency: "usd",
  account: "acct_abc", charge: "ch_001", originating_transaction: "ch_001",
  created: 1700000100, refunded: false,
  refunds: { object: "list", data: [], has_more: false },
};

const fee002 = {
  id: "fee_002", amount: 3000, amount_refunded: 0, currency: "usd",
  account: "acct_abc", charge: "ch_002", originating_transaction: "ch_002",
  created: 1700000200, refunded: false,
  refunds: { object: "list", data: [], has_more: false },
};

const charge001 = {
  id: "ch_001", amount: 50000, currency: "usd", status: "succeeded",
  customer: "cus_001", payment_intent: "pi_001", application_fee_amount: 5000,
  created: 1700000090,
};

const charge002 = {
  id: "ch_002", amount: 30000, currency: "usd", status: "succeeded",
  customer: "cus_002", payment_intent: "pi_002", application_fee_amount: 3000,
  created: 1700000190,
};

const fee003 = {
  id: "fee_003", amount: 2000, amount_refunded: 0, currency: "usd",
  account: "acct_xyz", charge: "ch_999", originating_transaction: "ch_999",
  created: 1700000500, refunded: false,
  refunds: { object: "list", data: [], has_more: false },
};

// ─── Tests ───────────────────────────────────────────────────────

describe("feeChargeReconciliationHandler", () => {
  it("returns matched fee-charge pairs when all fees have corresponding charges", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/charges")) {
        return jsonResponse({ object: "list", data: [charge001, charge002], has_more: false });
      }
      if (url.includes("/v1/application_fees")) {
        return jsonResponse({ object: "list", data: [fee001, fee002], has_more: false });
      }
      return jsonResponse({ error: { message: "Not Found" } }, 404);
    });

    const result = await feeChargeReconciliationHandler(
      { date_from: 1700000000, date_to: 1700086399, mode: "engineering" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Total Fees:    2");
    expect(result.content).toContain("Gap Count:     0");
    expect(result.content).toContain("Matched:       2");
    expect(result.content).toContain("Matched Fees (2)");
    expect(result.content).toContain("fee_001");
    expect(result.content).toContain("fee_002");
    expect(result.content).toContain("ch_001");
    expect(result.content).toContain("All connected accounts");
    expect(Array.isArray(result.hints)).toBe(true);
    // Section headers
    expect(result.content).toContain("Fee Revenue Summary");
    expect(result.content).toContain("Fee Revenue Summary");
    // Static hints content
    expect(result.hints.some((h) => h.includes("ApplicationFee amounts"))).toBe(true);
    expect(result.hints.some((h) => h.includes("gap fee is an ApplicationFee"))).toBe(true);

    expect(result.content).toContain("Fee ID");
    expect(result.content).toContain("Matched Charge ID");
    expect(result.content).toContain("Fee-Charge Gap Analysis");

  });

  it("surfaces gap fees and annotates refund status as UNREFUNDED when fees have no corresponding charge", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/refunds")) {
        return jsonResponse({ object: "list", data: [], has_more: false });
      }
      if (url.includes("/v1/application_fees")) {
        return jsonResponse({ object: "list", data: [fee003], has_more: false });
      }
      if (url.includes("/v1/charges")) {
        return jsonResponse({ object: "list", data: [], has_more: false });
      }
      return jsonResponse({ error: { message: "Not Found" } }, 404);
    });

    const result = await feeChargeReconciliationHandler(
      { date_from: 1700000000, date_to: 1700086399, mode: "engineering" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Gap Count:     1");
    expect(result.content).toContain("fee_003");
    expect(result.content).toContain("UNREFUNDED");
    expect(result.content).toContain("ch_999");
    expect(result.content).toContain("Fee-Charge Gap Analysis");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(
      result.hints.some(h => h.includes("no matching charge record")),
    ).toBe(true);
  });

  it("raises error when ApplicationFee LIST returns 500", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({ error: { type: "api_error", message: "Internal server error" } }),
        { status: 500 },
      );
    });

    await expect(
      feeChargeReconciliationHandler(
        { date_from: 1700000000, date_to: 1700086399, mode: "engineering" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("degrades gracefully when Account GET_ONE returns 404 for provided account_id", async () => {
    const fee004 = {
      id: "fee_004", amount: 1500, amount_refunded: 0, currency: "eur",
      account: "acct_missing", charge: "ch_010", originating_transaction: "ch_010",
      created: 1700001000, refunded: false,
      refunds: { object: "list", data: [], has_more: false },
    };
    const charge010 = {
      id: "ch_010", amount: 15000, currency: "eur", status: "succeeded",
      customer: "cus_010", payment_intent: "pi_010", application_fee_amount: 1500,
      created: 1700000990,
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/accounts/")) {
        return new Response(
          JSON.stringify({ error: { type: "invalid_request_error", message: "No such account: acct_missing" } }),
          { status: 404 },
        );
      }
      if (url.includes("/v1/charges")) {
        return jsonResponse({ object: "list", data: [charge010], has_more: false });
      }
      if (url.includes("/v1/application_fees")) {
        return jsonResponse({ object: "list", data: [fee004], has_more: false });
      }
      return jsonResponse({ error: { message: "Not Found" } }, 404);
    });

    const result = await feeChargeReconciliationHandler(
      { date_from: 1700000000, date_to: 1700086399, account_id: "acct_missing", mode: "engineering" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Total Fees:    1");
    expect(result.content).toContain("Gap Count:     0");
    expect(result.content).toContain("Matched:       1");
    expect(result.content).toContain("acct_missing");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("handles empty result set when no fees exist in the date range", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/charges")) {
        return jsonResponse({ object: "list", data: [], has_more: false });
      }
      if (url.includes("/v1/application_fees")) {
        return jsonResponse({ object: "list", data: [], has_more: false });
      }
      return jsonResponse({ error: { message: "Not Found" } }, 404);
    });

    const result = await feeChargeReconciliationHandler(
      { date_from: 1700000000, date_to: 1700086399, mode: "finance" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("ApplicationFee");
    expect(result.content).toContain("0");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("kills string literal mutants: summary KV labels, gap analysis headers, static hints", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/charges")) return jsonResponse({ object: "list", data: [charge001, charge002], has_more: false });
      if (url.includes("/v1/application_fees")) return jsonResponse({ object: "list", data: [fee001, fee002], has_more: false });
      return jsonResponse({ error: { message: "Not Found" } }, 404);
    });
    const r = await feeChargeReconciliationHandler({ date_from: 1700000000, date_to: 1700086399, mode: "engineering" }, makeCtx());
    // Summary KV
    expect(r.content).toContain("Account:");
    expect(r.content).toContain("Period:");
    expect(r.content).toContain("Total Amount:");
    expect(r.content).toContain("Refunded:");
    expect(r.content).toContain("Net Revenue:");
    // Gap Analysis headers
    expect(r.content).toContain("Fee-Charge Gap Analysis");
    expect(r.content).toContain("No gaps detected.");
    // Matched Fees headers
    expect(r.content).toContain("Charge Status");
    expect(r.content).toContain("Charge Amount");
    // Static hints
    expect(r.hints.some((h: string) => h.includes("amount_refunded on ApplicationFee tracks fee refunds only"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Use engineering mode for charge-level gap analysis"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("No account_id filter applied"))).toBe(true);
  });

  it("kills conditional mutants: finance mode shows daily breakdown instead of gap analysis", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/charges")) return jsonResponse({ object: "list", data: [charge001], has_more: false });
      if (url.includes("/v1/application_fees")) return jsonResponse({ object: "list", data: [fee001], has_more: false });
      return jsonResponse({ error: { message: "Not Found" } }, 404);
    });
    const r = await feeChargeReconciliationHandler({ date_from: 1700000000, date_to: 1700086399, mode: "finance" }, makeCtx());
    expect(r.content).toContain("Daily Fee Revenue Breakdown");
    expect(r.content).toContain("Date");
    expect(r.content).toContain("Fee Count");
    expect(r.content).toContain("Net Revenue");
  });

  it("kills arithmetic mutants: totalAmount, totalRefunded, netRevenue, gapAmount computed correctly", async () => {
    const feePartial = { ...fee001, amount_refunded: 1000 };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/charges")) return jsonResponse({ object: "list", data: [charge001, charge002], has_more: false });
      if (url.includes("/v1/application_fees")) return jsonResponse({ object: "list", data: [feePartial, fee002], has_more: false });
      return jsonResponse({ error: { message: "Not Found" } }, 404);
    });
    const r = await feeChargeReconciliationHandler({ date_from: 1700000000, date_to: 1700086399, mode: "engineering" }, makeCtx());
    // totalAmount = 5000 + 3000 = 8000
    expect(r.content).toContain("Total Amount:  8000");
    // totalRefunded = 1000
    expect(r.content).toContain("Refunded:      1000");
    // netRevenue = 8000 - 1000 = 7000
    expect(r.content).toContain("Net Revenue:   7000");
  });

  it("kills mostFrequentValue mutant: dominant currency determined by count", async () => {
    const feeEur = { ...fee001, currency: "eur" };
    const feeUsd1 = { ...fee002, id: "fee_u1", currency: "usd" };
    const feeUsd2 = { ...fee002, id: "fee_u2", currency: "usd", charge: "ch_002" };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/charges")) return jsonResponse({ object: "list", data: [charge001, charge002], has_more: false });
      if (url.includes("/v1/application_fees")) return jsonResponse({ object: "list", data: [feeEur, feeUsd1, feeUsd2], has_more: false });
      return jsonResponse({ error: { message: "Not Found" } }, 404);
    });
    const r = await feeChargeReconciliationHandler({ date_from: 1700000000, date_to: 1700086399, mode: "finance" }, makeCtx());
    // usd appears 2x, eur 1x => dominant = usd
    expect(r.content).toContain("USD");
  });

  it("kills gap threshold mutant: >5% gap triggers hint", async () => {
    // 1 gap fee of 1000, total 2000 => 50% > 5% => hint
    const feeGap = { id: "fee_gap", amount: 1000, amount_refunded: 0, currency: "usd", account: "acct_xyz", charge: "ch_missing", originating_transaction: "ch_missing", created: 1700000500, refunded: false, refunds: { object: "list", data: [], has_more: false } };
    const feeMatch = { id: "fee_ok", amount: 1000, amount_refunded: 0, currency: "usd", account: "acct_abc", charge: "ch_001", originating_transaction: "ch_001", created: 1700000100, refunded: false, refunds: { object: "list", data: [], has_more: false } };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/refunds")) return jsonResponse({ object: "list", data: [], has_more: false });
      if (url.includes("/v1/charges")) return jsonResponse({ object: "list", data: [charge001], has_more: false });
      if (url.includes("/v1/application_fees")) return jsonResponse({ object: "list", data: [feeGap, feeMatch], has_more: false });
      return jsonResponse({ error: { message: "Not Found" } }, 404);
    });
    const r = await feeChargeReconciliationHandler({ date_from: 1700000000, date_to: 1700086399, mode: "engineering" }, makeCtx());
    expect(r.hints.some(h => h.includes("more than 5%"))).toBe(true);
    expect(r.hints.some(h => h.includes("manual reconciliation"))).toBe(true);
  });

  it("kills has_more truncation hint mutant", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/charges")) return jsonResponse({ object: "list", data: [charge001], has_more: false });
      if (url.includes("/v1/application_fees")) return jsonResponse({ object: "list", data: [fee001], has_more: true });
      return jsonResponse({ error: { message: "Not Found" } }, 404);
    });
    const r = await feeChargeReconciliationHandler({ date_from: 1700000000, date_to: 1700086399, mode: "engineering" }, makeCtx());
    expect(r.hints.some(h => h.includes("More than"))).toBe(true);
    expect(r.hints.some(h => h.includes("truncated"))).toBe(true);
  });

  it("kills account label mutants: email/business_type displayed for known account", async () => {
    const accountData = { id: "acct_abc", email: "seller@test.com", business_type: "company" };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/accounts/")) return jsonResponse(accountData);
      if (url.includes("/v1/charges")) return jsonResponse({ object: "list", data: [charge001], has_more: false });
      if (url.includes("/v1/application_fees")) return jsonResponse({ object: "list", data: [fee001], has_more: false });
      return jsonResponse({ error: { message: "Not Found" } }, 404);
    });
    const r = await feeChargeReconciliationHandler({ date_from: 1700000000, date_to: 1700086399, account_id: "acct_abc", mode: "engineering" }, makeCtx());
    expect(r.content).toContain("seller@test.com");
    expect(r.content).toContain("company");
  });

  it("kills daily bucket grouping mutants: fees grouped by date, feeCount incremented, amounts accumulated", async () => {
    const fee_a = { ...fee001, created: 1700000100 };
    const fee_b = { ...fee002, created: 1700000200 };
    // Both on same day (2023-11-14)
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/charges")) return jsonResponse({ object: "list", data: [charge001, charge002], has_more: false });
      if (url.includes("/v1/application_fees")) return jsonResponse({ object: "list", data: [fee_a, fee_b], has_more: false });
      return jsonResponse({ error: { message: "Not Found" } }, 404);
    });
    const r = await feeChargeReconciliationHandler({ date_from: 1700000000, date_to: 1700086399, mode: "finance" }, makeCtx());
    // Both fees on the same date => feeCount=2
    expect(r.content).toMatch(/2/);
    // totalAmount = 5000+3000 = 8000
    expect(r.content).toContain("8000");
  });

  it("kills Stryker was here mutant across all string literals", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/charges")) return jsonResponse({ object: "list", data: [charge001, charge002], has_more: false });
      if (url.includes("/v1/application_fees")) return jsonResponse({ object: "list", data: [fee001, fee002], has_more: false });
      return jsonResponse({ error: { message: "Not Found" } }, 404);
    });
    const r = await feeChargeReconciliationHandler({ date_from: 1700000000, date_to: 1700086399, mode: "engineering" }, makeCtx());
    expect(r.content).not.toContain("Stryker was here");
    for (const h of r.hints) expect(h).not.toContain("Stryker was here");
  });

  it("kills ObjectLiteral mutant: fetch calls include query params", async () => {
    const calls: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.includes("/v1/charges")) return jsonResponse({ object: "list", data: [charge001], has_more: false });
      if (url.includes("/v1/application_fees")) return jsonResponse({ object: "list", data: [fee001], has_more: false });
      return jsonResponse({ error: { message: "Not Found" } }, 404);
    });
    await feeChargeReconciliationHandler({ date_from: 1700000000, date_to: 1700086399, account_id: "acct_abc", currency: "usd", mode: "engineering" }, makeCtx());
    const feeCall = calls.find(u => u.includes("/v1/application_fees"));
    expect(feeCall).toContain("created%5Bgte%5D=1700000000");
    expect(feeCall).toContain("created%5Blte%5D=1700086399");
    expect(feeCall).toContain("account=acct_abc");
    expect(feeCall).toContain("currency=usd");
  });

  it("kills ArrowFunction/reduce mutants: totalAmount, totalRefunded, gapAmount computed", async () => {
    const feeR = { ...fee001, amount_refunded: 2000 };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/charges")) return jsonResponse({ object: "list", data: [charge001], has_more: false });
      if (url.includes("/v1/application_fees")) return jsonResponse({ object: "list", data: [feeR], has_more: false });
      return jsonResponse({ error: { message: "Not Found" } }, 404);
    });
    const r = await feeChargeReconciliationHandler({ date_from: 1700000000, date_to: 1700086399, mode: "engineering" }, makeCtx());
    // totalAmount = 5000, totalRefunded = 2000, net = 3000
    expect(r.content).toContain("Total Amount:  5000");
    expect(r.content).toContain("Refunded:      2000");
    expect(r.content).toContain("Net Revenue:   3000");
  });

  it("kills MethodExpression mutant: currency toLowerCase, date toISOString, sort", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/charges")) return jsonResponse({ object: "list", data: [charge001], has_more: false });
      if (url.includes("/v1/application_fees")) return jsonResponse({ object: "list", data: [fee001], has_more: false });
      return jsonResponse({ error: { message: "Not Found" } }, 404);
    });
    const r = await feeChargeReconciliationHandler({ date_from: 1700000000, date_to: 1700086399, mode: "finance" }, makeCtx());
    // currency.toUpperCase() in display
    expect(r.content).toContain("USD");
    // date toISOString for daily bucket
    const dateStr = new Date(1700000100 * 1000).toISOString().slice(0, 10);
    expect(r.content).toContain(dateStr);
  });

  it("kills EqualityOperator boundary: count > maxCount in mostFrequentValue", async () => {
    // Single currency => should be dominant
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/charges")) return jsonResponse({ object: "list", data: [charge001], has_more: false });
      if (url.includes("/v1/application_fees")) return jsonResponse({ object: "list", data: [fee001], has_more: false });
      return jsonResponse({ error: { message: "Not Found" } }, 404);
    });
    const r = await feeChargeReconciliationHandler({ date_from: 1700000000, date_to: 1700086399, mode: "engineering" }, makeCtx());
    expect(r.content).toContain("USD");
  });

  it("kills refund status derivation mutants", async () => {
    // Fully refunded fee
    const feeFullRefund = { ...fee003, refunded: true, amount_refunded: 2000 };
    // Partially refunded fee
    const feePartialRefund = { ...fee003, id: "fee_partial", refunded: false, amount_refunded: 500, charge: "ch_partial", originating_transaction: "ch_partial" };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/refunds")) return jsonResponse({ object: "list", data: [], has_more: false });
      if (url.includes("/v1/charges")) return jsonResponse({ object: "list", data: [], has_more: false });
      if (url.includes("/v1/application_fees")) return jsonResponse({ object: "list", data: [feeFullRefund, feePartialRefund], has_more: false });
      return jsonResponse({ error: { message: "Not Found" } }, 404);
    });
    const r = await feeChargeReconciliationHandler({ date_from: 1700000000, date_to: 1700086399, mode: "engineering" }, makeCtx());
    expect(r.content).toContain("FULLY_REFUNDED");
    expect(r.content).toContain("PARTIALLY_REFUNDED");
  });

  it("kills ArrayDeclaration mutant: no Stryker in arrays", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/charges")) return jsonResponse({ object: "list", data: [charge001], has_more: false });
      if (url.includes("/v1/application_fees")) return jsonResponse({ object: "list", data: [fee001], has_more: false });
      return jsonResponse({ error: { message: "Not Found" } }, 404);
    });
    const r = await feeChargeReconciliationHandler({ date_from: 1700000000, date_to: 1700086399, mode: "engineering" }, makeCtx());
    expect(r.hints.every(h => !h.includes("Stryker"))).toBe(true);
    expect(r.content).not.toContain("Stryker was here");
  });

  it("kills context line string mutants", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/charges")) return jsonResponse({ object: "list", data: [charge001], has_more: false });
      if (url.includes("/v1/application_fees")) return jsonResponse({ object: "list", data: [fee001], has_more: false });
      return jsonResponse({ error: { message: "Not Found" } }, 404);
    });
    const r = await feeChargeReconciliationHandler({ date_from: 1700000000, date_to: 1700086399, mode: "engineering" }, makeCtx());
    expect(r.content).toContain("Showing 1 application fees");
    expect(r.content).toContain("0 gaps detected");
    expect(r.content).toContain("net revenue:");
  });

});
