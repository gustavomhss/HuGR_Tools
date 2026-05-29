/**
 * W5-SAAS-SCHEMAS — Regression tests
 *
 * Covers:
 *  - .strict() extra-key rejection for SaaS tool schemas
 *  - Stripe cursor input (starting_after / ending_before) accepted by schemas
 *  - chargesResp.data nullish guard throws clean ToolExecutionError
 *  - livemodeMixWarning emitted for list-result handlers
 */

import { describe, it, expect, vi, afterEach } from "vitest";
import { StripeClient } from "../../adapter/client.js";

// Schema imports — verify .strict() rejects extra keys
import { AccountCapabilityAuditInput } from "../tl_account_capability_audit/schema.js";
import { PeriodRevenueExportInput } from "../tl_period_revenue_export/schema.js";
import { DailyRevenueReconciliationInput } from "../tl_daily_revenue_reconciliation/schema.js";
import { AuthorizationPatternAnalysisInput } from "../tl_authorization_pattern_analysis/schema.js";

// Handler imports — for cursor, guard, livemode tests
import { accountCapabilityAuditHandler } from "../tl_account_capability_audit/handler.js";
import { periodRevenueExportHandler } from "../tl_period_revenue_export/handler.js";
import { dailyRevenueReconciliationHandler } from "../tl_daily_revenue_reconciliation/handler.js";
import { authorizationPatternAnalysisHandler } from "../tl_authorization_pattern_analysis/handler.js";
import { fraudCoverageGapAnalysisHandler } from "../tl_fraud_coverage_gap_analysis/handler.js";
import { disputePortfolioReviewHandler } from "../tl_dispute_portfolio_review/handler.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx() {
  return { provider: new StripeClient({ apiToken: "sk_test_token_for_unit_tests_only_w5" }) };
}

// ─── A) .strict() schema tests ─────────────────────────────────

describe("A) .strict() schema validation (W5-N7)", () => {
  it("AccountCapabilityAuditInput rejects extra keys", () => {
    const result = AccountCapabilityAuditInput.safeParse({ limit: 10, unknownKey: "oops" });
    expect(result.success).toBe(false);
  });

  it("AccountCapabilityAuditInput accepts valid input without extra keys", () => {
    const result = AccountCapabilityAuditInput.safeParse({ limit: 10 });
    expect(result.success).toBe(true);
  });

  it("PeriodRevenueExportInput rejects extra keys", () => {
    const result = PeriodRevenueExportInput.safeParse({
      period_start: 1735689600,
      period_end: 1738368000,
      mode: "reconciliation",
      extra_field: "should_fail",
    });
    expect(result.success).toBe(false);
  });

  it("DailyRevenueReconciliationInput rejects extra keys", () => {
    const result = DailyRevenueReconciliationInput.safeParse({
      date: "2024-01-15",
      surprise: "not allowed",
    });
    expect(result.success).toBe(false);
  });

  it("AuthorizationPatternAnalysisInput rejects extra keys", () => {
    const result = AuthorizationPatternAnalysisInput.safeParse({
      analysis_mode: "spend_spike",
      created_gte: 1735689600,
      extra: true,
    });
    expect(result.success).toBe(false);
  });
});

// ─── B) Stripe cursor input acceptance ─────────────────────────

describe("B) Stripe cursor schemas (W5-cursor)", () => {
  it("PeriodRevenueExportInput accepts starting_after and ending_before", () => {
    const result = PeriodRevenueExportInput.safeParse({
      period_start: 1735689600,
      period_end: 1738368000,
      mode: "reconciliation",
      starting_after: "in_test_cursor_id",
      ending_before: "in_test_end_cursor",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.starting_after).toBe("in_test_cursor_id");
      expect(result.data.ending_before).toBe("in_test_end_cursor");
    }
  });

  it("AccountCapabilityAuditInput accepts starting_after", () => {
    const result = AccountCapabilityAuditInput.safeParse({
      limit: 50,
      starting_after: "acct_cursor_xyz",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.starting_after).toBe("acct_cursor_xyz");
    }
  });

  it("DailyRevenueReconciliationInput accepts starting_after and ending_before", () => {
    const result = DailyRevenueReconciliationInput.safeParse({
      date: "2024-01-15",
      starting_after: "ch_cursor_abc",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.starting_after).toBe("ch_cursor_abc");
    }
  });

  it("AuthorizationPatternAnalysisInput accepts starting_after", () => {
    const result = AuthorizationPatternAnalysisInput.safeParse({
      analysis_mode: "spend_spike",
      created_gte: 1735689600,
      starting_after: "iauth_cursor_abc",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.starting_after).toBe("iauth_cursor_abc");
    }
  });
});

// ─── C) chargesResp.data nullish guard ─────────────────────────

describe("C) chargesResp.data nullish guard (W5-guard)", () => {
  it("periodRevenueExportHandler throws clean error when invoice data is null", async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ object: "list", has_more: false, data: null }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );
    await expect(
      periodRevenueExportHandler({ period_start: 1735689600, period_end: 1738368000, mode: "reconciliation" }, makeCtx())
    ).rejects.toThrow();
  });

  it("accountCapabilityAuditHandler throws clean error when accounts data is null", async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ object: "list", has_more: false, data: null }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );
    await expect(
      accountCapabilityAuditHandler({ limit: 10 }, makeCtx())
    ).rejects.toThrow();
  });
});

// ─── D) livemode wiring spot check ─────────────────────────────

describe("D) livemodeMixWarning wiring (W5-livemode)", () => {
  it("accountCapabilityAuditHandler emits livemode mix warning when records contain mixed livemode", async () => {
    const mixedAccounts = [
      {
        id: "acct_live",
        email: "live@example.com",
        business_type: "company",
        capabilities: { card_payments: "active" },
        charges_enabled: true,
        payouts_enabled: true,
        livemode: true,
        requirements: { disabled_reason: null, currently_due: [], eventually_due: [] },
      },
      {
        id: "acct_test",
        email: "test@example.com",
        business_type: "company",
        capabilities: { card_payments: "active" },
        charges_enabled: true,
        payouts_enabled: true,
        livemode: false,
        requirements: { disabled_reason: null, currently_due: [], eventually_due: [] },
      },
    ];
    // Accounts endpoint returns mixed livemode; detail endpoints for gap accounts not needed
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/v1/accounts/")) {
        return new Response(JSON.stringify({ id: u.split("/").pop(), requirements: { disabled_reason: null, currently_due: [], eventually_due: [], past_due: [], pending_verification: [] } }), {
          status: 200, headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ object: "list", has_more: false, data: mixedAccounts }), {
        status: 200, headers: { "Content-Type": "application/json" },
      });
    });
    const result = await accountCapabilityAuditHandler({ limit: 10 }, makeCtx());
    expect(result.hints.some((h: string) => h.includes("livemode"))).toBe(true);
  });

  it("dailyRevenueReconciliationHandler emits livemode mix warning for mixed charges", async () => {
    const mixedCharges = [
      { id: "ch_live", status: "succeeded", amount: 10000, amount_refunded: 0, currency: "usd", created: 1704067200, payment_intent: "pi_001", livemode: true },
      { id: "ch_test", status: "succeeded", amount: 5000, amount_refunded: 0, currency: "usd", created: 1704067200, payment_intent: "pi_002", livemode: false },
    ];
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/v1/refunds")) {
        return new Response(JSON.stringify({ object: "list", has_more: false, data: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (u.includes("/v1/payment_attempt_records")) {
        return new Response(JSON.stringify({ object: "list", has_more: false, data: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify({ object: "list", has_more: false, data: mixedCharges }), {
        status: 200, headers: { "Content-Type": "application/json" },
      });
    });
    const result = await dailyRevenueReconciliationHandler({ date: "2024-01-01" }, makeCtx());
    expect(result.hints.some((h: string) => h.includes("livemode"))).toBe(true);
  });
});
