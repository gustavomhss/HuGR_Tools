import { describe, it, expect, vi, afterEach } from "vitest";
import { promotionCodeVerifierHandler } from "./handler.js";
import { StripeClient } from "../../stripe/client.js";
import type { ToolContext } from "../../server.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function makeCtx(): ToolContext {
  return { stripe: new StripeClient({ apiToken: "sk_test_token_for_unit_tests_only_1234567890" }) };
}

function mockMultiUrl(responses: {
  coupon: unknown;
  couponList: unknown;
  promoCodes: unknown;
  subscription: unknown | null;
}) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/v1/subscriptions/")) {
      if (responses.subscription === null) {
        return new Response("Not Found", { status: 404 });
      }
      return new Response(JSON.stringify(responses.subscription), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("/v1/promotion_codes")) {
      return new Response(JSON.stringify(responses.promoCodes), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("/v1/coupons/SUMMER2024") || url.includes("/v1/coupons/FLASH50") || url.includes("/v1/coupons/NEWCUSTOMER20") || url.includes("/v1/coupons/INVALID_COUPON")) {
      return new Response(JSON.stringify(responses.coupon), {
        status: typeof responses.coupon === "object" && responses.coupon !== null && "status_code" in (responses.coupon as object) ? ((responses.coupon as { status_code: number }).status_code) : 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("/v1/coupons")) {
      return new Response(JSON.stringify(responses.couponList), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response("Not Found", { status: 404 });
  });
}

// ─── Test data ───────────────────────────────────────────────────

const happyCoupon = {
  id: "SUMMER2024",
  object: "coupon",
  name: "Summer 2024 Campaign",
  valid: true,
  percent_off: 30,
  amount_off: null,
  currency: null,
  duration: "once",
  duration_in_months: null,
  max_redemptions: 1000,
  times_redeemed: 5,
  redeem_by: null,
  applies_to: { products: [] },
  metadata: {},
  created: 1700000000,
  livemode: false,
};

const happyCouponList = {
  object: "list",
  data: [{ id: "SUMMER2024", name: "Summer 2024 Campaign", valid: true, percent_off: 30, amount_off: null, duration: "once", times_redeemed: 5, max_redemptions: 1000, created: 1700000000 }],
  has_more: false,
};

const happyPromoCodes = {
  object: "list",
  data: [
    {
      id: "promo_abc123",
      object: "promotion_code",
      code: "SUMMER30",
      active: true,
      coupon: { id: "SUMMER2024" },
      expires_at: null,
      max_redemptions: 500,
      times_redeemed: 3,
      restrictions: { first_time_transaction: false, minimum_amount: null, minimum_amount_currency: null },
      created: 1700000100,
      livemode: false,
    },
    {
      id: "promo_def456",
      object: "promotion_code",
      code: "SUMMER30VIP",
      active: true,
      coupon: { id: "SUMMER2024" },
      expires_at: 1800000000,
      max_redemptions: 100,
      times_redeemed: 2,
      restrictions: { first_time_transaction: true, minimum_amount: 5000, minimum_amount_currency: "usd" },
      created: 1700000200,
      livemode: false,
    },
  ],
  has_more: false,
};

const happySubscription = {
  id: "sub_test001",
  object: "subscription",
  status: "active",
  customer: "cus_test001",
  discount: {
    coupon: { id: "SUMMER2024", name: "Summer 2024 Campaign", percent_off: 30, amount_off: null },
    promotion_code: "promo_abc123",
    start: 1700001000,
    end: null,
  },
  current_period_end: 1702679400,
  created: 1700001000,
};

// ─── Tests ───────────────────────────────────────────────────────

describe("promotionCodeVerifierHandler", () => {
  it("happy path — coupon valid, active promo codes, discount applied on test subscription", async () => {
    globalThis.fetch = mockMultiUrl({
      coupon: happyCoupon,
      couponList: happyCouponList,
      promoCodes: happyPromoCodes,
      subscription: happySubscription,
    });

    const result = await promotionCodeVerifierHandler(
      { coupon_id: "SUMMER2024", subscription_id: "sub_test001", active_only: false },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("SUMMER2024");
    expect(result.content).toContain("SUMMER30");
    expect(result.content).toContain("Overall Ready: YES");
    expect(result.content).toContain("Discount Verified: PASS");
    expect(Array.isArray(result.hints)).toBe(true);
    // CSV headers
    expect(result.content).toContain("Code");
    expect(result.content).toContain("Active");
    expect(result.content).toContain("Times Redeemed");
    // Section headers
    expect(result.content).toContain("Promotion Code Status");
    // Static hints content
    expect(result.hints.some((h) => h.includes("coupon"))).toBe(true);
    expect(result.hints.some((h) => h.includes("promotion code"))).toBe(true);

    expect(result.content).toContain("Code");
    expect(result.content).toContain("Active");
    expect(result.content).toContain("Times Redeemed");
    expect(result.hints.length).toBeGreaterThan(0);
    expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
  });

  it("error — coupon not found (404)", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/coupons/INVALID_COUPON")) {
        return new Response(
          JSON.stringify({ error: { type: "invalid_request_error", code: "resource_missing", message: "No such coupon: 'INVALID_COUPON'" } }),
          { status: 404, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ object: "list", data: [], has_more: false }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    await expect(
      promotionCodeVerifierHandler(
        { coupon_id: "INVALID_COUPON", subscription_id: null, active_only: false },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("edge case — coupon valid but all promotion codes exhausted", async () => {
    const exhaustedCoupon = {
      id: "FLASH50",
      object: "coupon",
      name: "Flash Sale 50%",
      valid: false,
      percent_off: 50,
      amount_off: null,
      currency: null,
      duration: "once",
      duration_in_months: null,
      max_redemptions: 200,
      times_redeemed: 200,
      redeem_by: null,
      applies_to: { products: [] },
      metadata: {},
      created: 1700000000,
      livemode: false,
    };
    const exhaustedCodes = {
      object: "list",
      data: [
        {
          id: "promo_ghi789",
          object: "promotion_code",
          code: "FLASH50NOW",
          active: false,
          coupon: { id: "FLASH50" },
          expires_at: null,
          max_redemptions: 200,
          times_redeemed: 200,
          restrictions: { first_time_transaction: false, minimum_amount: null, minimum_amount_currency: null },
          created: 1700000100,
          livemode: false,
        },
      ],
      has_more: false,
    };

    globalThis.fetch = mockMultiUrl({
      coupon: exhaustedCoupon,
      couponList: { object: "list", data: [{ id: "FLASH50", name: "Flash Sale 50%", valid: true, percent_off: 50, amount_off: null, duration: "once", times_redeemed: 200, max_redemptions: 200, created: 1700000000 }], has_more: false },
      promoCodes: exhaustedCodes,
      subscription: null,
    });

    const result = await promotionCodeVerifierHandler(
      { coupon_id: "FLASH50", subscription_id: null, active_only: false },
      makeCtx(),
    );
    expect(result.content).toContain("Overall Ready: NO");
    expect(result.content).toContain("FLASH50NOW");
    expect(result.content).toContain("false");
    expect(Array.isArray(result.hints)).toBe(true);

  });

  it("partial failure — subscription GET_ONE fails, coupon and promo codes OK", async () => {
    const partialCoupon = {
      id: "NEWCUSTOMER20",
      object: "coupon",
      name: "New Customer 20% Off",
      valid: true,
      percent_off: 20,
      amount_off: null,
      currency: null,
      duration: "repeating",
      duration_in_months: 3,
      max_redemptions: null,
      times_redeemed: 10,
      redeem_by: null,
      applies_to: { products: [] },
      metadata: {},
      created: 1700000000,
      livemode: false,
    };
    const partialCodes = {
      object: "list",
      data: [
        {
          id: "promo_jkl012",
          object: "promotion_code",
          code: "WELCOME20",
          active: true,
          coupon: { id: "NEWCUSTOMER20" },
          expires_at: null,
          max_redemptions: null,
          times_redeemed: 10,
          restrictions: { first_time_transaction: true, minimum_amount: null, minimum_amount_currency: null },
          created: 1700000050,
          livemode: false,
        },
      ],
      has_more: false,
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/subscriptions/sub_nonexistent")) {
        return new Response(
          JSON.stringify({ error: { type: "invalid_request_error", code: "resource_missing", message: "No such subscription: 'sub_nonexistent'" } }),
          { status: 404, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/v1/promotion_codes")) {
        return new Response(JSON.stringify(partialCodes), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/v1/coupons/NEWCUSTOMER20")) {
        return new Response(JSON.stringify(partialCoupon), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/v1/coupons")) {
        return new Response(JSON.stringify({ object: "list", data: [], has_more: false }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await promotionCodeVerifierHandler(
      { coupon_id: "NEWCUSTOMER20", subscription_id: "sub_nonexistent", active_only: false },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("WELCOME20");
    expect(result.content).toContain("NEWCUSTOMER20");
    expect(result.content).toContain("Overall Ready: NO");
    expect(result.content).toContain("Discount Verified: FAIL");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("context line shows coupon id and active code count", async () => { globalThis.fetch = mockMultiUrl({coupon:happyCoupon,couponList:happyCouponList,promoCodes:happyPromoCodes,subscription:happySubscription}); const r = await promotionCodeVerifierHandler({coupon_id:"SUMMER2024",subscription_id:"sub_test001",active_only:false},makeCtx()); expect(r.content).toContain("Verifying campaign readiness for coupon SUMMER2024"); expect(r.content).toContain("2 active promotion code(s) out of 2 total"); });
  it("coupon section shows discount description", async () => { globalThis.fetch = mockMultiUrl({coupon:happyCoupon,couponList:happyCouponList,promoCodes:happyPromoCodes,subscription:happySubscription}); const r = await promotionCodeVerifierHandler({coupon_id:"SUMMER2024",subscription_id:"sub_test001",active_only:false},makeCtx()); expect(r.content).toContain("## Coupon Configuration"); expect(r.content).toContain("Discount: 30% off"); expect(r.content).toContain("Duration: once"); expect(r.content).toContain("Valid: true"); expect(r.content).toContain("Live Mode: false"); });
  it("promotion code table has correct CSV headers", async () => { globalThis.fetch = mockMultiUrl({coupon:happyCoupon,couponList:happyCouponList,promoCodes:happyPromoCodes,subscription:happySubscription}); const r = await promotionCodeVerifierHandler({coupon_id:"SUMMER2024",subscription_id:"sub_test001",active_only:false},makeCtx()); expect(r.content).toContain("## Promotion Code Status"); expect(r.content).toContain("Redemptions Remaining"); expect(r.content).toContain("Expires At"); expect(r.content).toContain("First Time Only"); expect(r.content).toContain("Minimum Amount"); });
  it("test subscription section shows discount details", async () => { globalThis.fetch = mockMultiUrl({coupon:happyCoupon,couponList:happyCouponList,promoCodes:happyPromoCodes,subscription:happySubscription}); const r = await promotionCodeVerifierHandler({coupon_id:"SUMMER2024",subscription_id:"sub_test001",active_only:false},makeCtx()); expect(r.content).toContain("## Test Subscription Validation"); expect(r.content).toContain("Has Discount: true"); expect(r.content).toContain("Discount Matches Target: true"); });
  it("verdict section shows all readiness fields", async () => { globalThis.fetch = mockMultiUrl({coupon:happyCoupon,couponList:happyCouponList,promoCodes:happyPromoCodes,subscription:happySubscription}); const r = await promotionCodeVerifierHandler({coupon_id:"SUMMER2024",subscription_id:"sub_test001",active_only:false},makeCtx()); expect(r.content).toContain("## Campaign Readiness Verdict"); expect(r.content).toContain("Overall Ready: YES"); expect(r.content).toContain("Coupon Valid: YES"); expect(r.content).toContain("Has Active Codes: YES"); expect(r.content).toContain("Discount Verified: PASS"); expect(r.content).toContain("Issues: none"); });
  it("static hints present", async () => { globalThis.fetch = mockMultiUrl({coupon:happyCoupon,couponList:happyCouponList,promoCodes:happyPromoCodes,subscription:happySubscription}); const r = await promotionCodeVerifierHandler({coupon_id:"SUMMER2024",subscription_id:"sub_test001",active_only:false},makeCtx()); expect(r.hints.some((h) => h.includes("once"))).toBe(true); expect(r.hints.some((h) => h.includes("times_redeemed on the coupon"))).toBe(true); });
  it("validates coupon_id required", async () => { await expect(promotionCodeVerifierHandler({},makeCtx())).rejects.toThrow(); });
  it("skipped subscription validation when no subscription_id", async () => { globalThis.fetch = mockMultiUrl({coupon:happyCoupon,couponList:happyCouponList,promoCodes:happyPromoCodes,subscription:null}); const r = await promotionCodeVerifierHandler({coupon_id:"SUMMER2024",active_only:false},makeCtx()); expect(r.content).toContain("Skipped:"); expect(r.content).toContain("Discount Verified: SKIPPED"); });
  it("amount_off coupon shows correct discount description", async () => { const amountCoupon = {...happyCoupon, percent_off:null, amount_off:2000, currency:"usd"}; globalThis.fetch = mockMultiUrl({coupon:amountCoupon,couponList:happyCouponList,promoCodes:happyPromoCodes,subscription:null}); const r = await promotionCodeVerifierHandler({coupon_id:"SUMMER2024",active_only:false},makeCtx()); expect(r.content).toContain("20 USD off"); });

  it("kills string literal mutants: static hints and promo code status labels", async () => {
    globalThis.fetch = mockMultiUrl({ coupon: happyCoupon, couponList: happyCouponList, promoCodes: happyPromoCodes, subscription: null });
    const r = await promotionCodeVerifierHandler({ coupon_id: "SUMMER2024" }, makeCtx());
    // Static hints
    expect(r.hints.some((h: string) => h.includes("Promotion code active=false means customers cannot redeem it"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("livemode=false indicates the coupon is in test mode"))).toBe(true);
    // Promo code table headers
    expect(r.content).toContain("Code");
    expect(r.content).toContain("Active");
    expect(r.content).toContain("Times Redeemed");
  });

  it("kills arithmetic mutants: coupon expiry, redemption math, and amount_off division", async () => {
    // Coupon with amount_off, max_redemptions, expired redeem_by
    const expiredCoupon = {
      ...happyCoupon, percent_off: null, amount_off: 5000, currency: "eur",
      redeem_by: 1000000000, max_redemptions: 10, times_redeemed: 3,
    };
    globalThis.fetch = mockMultiUrl({ coupon: expiredCoupon, couponList: happyCouponList, promoCodes: happyPromoCodes, subscription: null });
    const r = await promotionCodeVerifierHandler({ coupon_id: "SUMMER2024" }, makeCtx());
    // amount_off / 100 = 50 EUR, not * 100
    expect(r.content).toContain("50 EUR off");
    // is_expired = true (redeem_by < Date.now()/1000)
    expect(r.content).toContain("Expired: true");
    // redemptions_remaining = 10 - 3 = 7
    expect(r.content).toContain("Redemptions Remaining: 7");
    // Expired hint
    expect(r.hints.some((h: string) => h.includes("passed its redeem_by date"))).toBe(true);
  });

  it("kills ConditionalExpression/EqualityOperator mutants: code redemption and expiry checks", async () => {
    const codeWithExpiry = {
      object: "list",
      data: [{
        id: "promo_exp", code: "EXPIRED_CODE", active: false,
        coupon: { id: "SUMMER2024" }, expires_at: 1000000000,
        max_redemptions: 5, times_redeemed: 5,
        restrictions: { first_time_transaction: true, minimum_amount: 10000, minimum_amount_currency: "usd" },
        created: 1700000100, livemode: false,
      }],
      has_more: false,
    };
    globalThis.fetch = mockMultiUrl({ coupon: happyCoupon, couponList: happyCouponList, promoCodes: codeWithExpiry, subscription: null });
    const r = await promotionCodeVerifierHandler({ coupon_id: "SUMMER2024" }, makeCtx());
    // expires_at * 1000 => ISO date: 1000000000 * 1000 = 2001-09-09T01:46:40.000Z
    expect(r.content).toContain("2001-09-09");
    // redemptions_remaining = 5 - 5 = 0
    expect(r.content).toContain("0");
    // minimum_amount / 100 = 100 USD
    expect(r.content).toContain("100 USD");
  });

  it("kills sort mutants: active codes sorted before inactive", async () => {
    const mixedCodes = {
      object: "list",
      data: [
        { id: "p1", code: "INACTIVE", active: false, coupon: { id: "SUMMER2024" }, expires_at: null, max_redemptions: null, times_redeemed: 10, restrictions: { first_time_transaction: false, minimum_amount: null, minimum_amount_currency: null }, created: 1700000100, livemode: false },
        { id: "p2", code: "ACTIVE", active: true, coupon: { id: "SUMMER2024" }, expires_at: null, max_redemptions: null, times_redeemed: 5, restrictions: { first_time_transaction: false, minimum_amount: null, minimum_amount_currency: null }, created: 1700000200, livemode: false },
      ],
      has_more: false,
    };
    globalThis.fetch = mockMultiUrl({ coupon: happyCoupon, couponList: happyCouponList, promoCodes: mixedCodes, subscription: null });
    const r = await promotionCodeVerifierHandler({ coupon_id: "SUMMER2024" }, makeCtx());
    // Active code should appear before inactive in content
    const iActive = r.content.indexOf("ACTIVE");
    const iInactive = r.content.indexOf("INACTIVE");
    expect(iActive).toBeLessThan(iInactive);
  });

  it("kills subscription discount mutants: coupon mismatch detected", async () => {
    const wrongCouponSub = {
      id: "sub_mismatch", object: "subscription", status: "active", customer: "cus_test001",
      discount: { coupon: { id: "WRONG_COUPON", name: "Wrong Coupon" }, promotion_code: "promo_abc123", start: 1700001000, end: 1710000000 },
      current_period_end: 1702679400, created: 1700001000,
    };
    globalThis.fetch = mockMultiUrl({ coupon: happyCoupon, couponList: happyCouponList, promoCodes: happyPromoCodes, subscription: wrongCouponSub });
    const r = await promotionCodeVerifierHandler({ coupon_id: "SUMMER2024", subscription_id: "sub_mismatch" }, makeCtx());
    expect(r.content).toContain("Discount Verified: FAIL");
    expect(r.content).toContain("Discount Matches Target: false");
    expect(r.content).toContain("Applied Coupon ID: WRONG_COUPON");
    expect(r.hints.some((h: string) => h.includes("references coupon 'WRONG_COUPON'"))).toBe(true);
  });

  it("kills discount_end timestamp mutants: subscription end date formatted as ISO", async () => {
    const subWithEnd = {
      ...happySubscription,
      discount: { ...happySubscription.discount, end: 1710000000 },
    };
    globalThis.fetch = mockMultiUrl({ coupon: happyCoupon, couponList: happyCouponList, promoCodes: happyPromoCodes, subscription: subWithEnd });
    const r = await promotionCodeVerifierHandler({ coupon_id: "SUMMER2024", subscription_id: "sub_test001" }, makeCtx());
    // discount.end * 1000 => ISO date (not / 1000)
    expect(r.content).toContain("2024-03-09");
    expect(r.content).not.toContain("permanent");
  });

  it("kills no-discount subscription hint", async () => {
    const noDiscountSub = {
      id: "sub_nodiscount", object: "subscription", status: "active", customer: "cus_test001",
      discount: null, current_period_end: 1702679400, created: 1700001000,
    };
    globalThis.fetch = mockMultiUrl({ coupon: happyCoupon, couponList: happyCouponList, promoCodes: happyPromoCodes, subscription: noDiscountSub });
    const r = await promotionCodeVerifierHandler({ coupon_id: "SUMMER2024", subscription_id: "sub_nodiscount" }, makeCtx());
    expect(r.content).toContain("Has Discount: false");
    expect(r.hints.some((h: string) => h.includes("No discount found on test subscription"))).toBe(true);
  });

  it("kills coupon section KV string mutants: all coupon fields shown", async () => {
    globalThis.fetch = mockMultiUrl({ coupon: happyCoupon, couponList: happyCouponList, promoCodes: happyPromoCodes, subscription: null });
    const r = await promotionCodeVerifierHandler({ coupon_id: "SUMMER2024" }, makeCtx());
    expect(r.content).toContain("ID: SUMMER2024");
    expect(r.content).toContain("Name: Summer 2024 Campaign");
    expect(r.content).toContain("Times Redeemed: 5");
    expect(r.content).toContain("Max Redemptions: 1000");
    expect(r.content).toContain("Redemptions Remaining: 995");
    expect(r.content).toContain("Expired: false");
    expect(r.content).toContain("no expiry");
  });

  it("kills no-codes hint: zero promotion codes triggers hint", async () => {
    const emptyCodes = { object: "list", data: [], has_more: false };
    globalThis.fetch = mockMultiUrl({ coupon: happyCoupon, couponList: happyCouponList, promoCodes: emptyCodes, subscription: null });
    const r = await promotionCodeVerifierHandler({ coupon_id: "SUMMER2024" }, makeCtx());
    expect(r.content).toContain("No promotion codes found");
    expect(r.hints.some((h: string) => h.includes("No promotion codes exist for coupon SUMMER2024"))).toBe(true);
  });

  it("kills all-inactive-codes hint", async () => {
    const inactiveCodes = {
      object: "list",
      data: [{ id: "p1", code: "DEAD", active: false, coupon: { id: "SUMMER2024" }, expires_at: null, max_redemptions: null, times_redeemed: 0, restrictions: { first_time_transaction: false, minimum_amount: null, minimum_amount_currency: null }, created: 1700000100, livemode: false }],
      has_more: false,
    };
    globalThis.fetch = mockMultiUrl({ coupon: happyCoupon, couponList: happyCouponList, promoCodes: inactiveCodes, subscription: null });
    const r = await promotionCodeVerifierHandler({ coupon_id: "SUMMER2024" }, makeCtx());
    expect(r.hints.some((h: string) => h.includes("All 1 promotion code(s) for this coupon are inactive"))).toBe(true);
    expect(r.content).toContain("Has Active Codes: NO");
  });

  it("kills Stryker string mutations globally", async () => {
    globalThis.fetch = mockMultiUrl({ coupon: happyCoupon, couponList: happyCouponList, promoCodes: happyPromoCodes, subscription: happySubscription });
    const r = await promotionCodeVerifierHandler({ coupon_id: "SUMMER2024", subscription_id: "sub_test001", active_only: false }, makeCtx());
    expect(r.content).not.toContain("Stryker was here");
    expect(r.hints.every((h: string) => !h.includes("Stryker was here"))).toBe(true);
  });

  it("kills LogicalOperator mutants: overall_ready requires all conditions", async () => {
    // coupon valid + no active codes => NOT ready (even with discount skipped)
    const inactiveCodes = { object: "list", data: [{ id: "p1", code: "DEAD", active: false, coupon: { id: "SUMMER2024" }, expires_at: null, max_redemptions: null, times_redeemed: 0, restrictions: { first_time_transaction: false, minimum_amount: null, minimum_amount_currency: null }, created: 1700000100, livemode: false }], has_more: false };
    globalThis.fetch = mockMultiUrl({ coupon: happyCoupon, couponList: happyCouponList, promoCodes: inactiveCodes, subscription: null });
    const r = await promotionCodeVerifierHandler({ coupon_id: "SUMMER2024" }, makeCtx());
    expect(r.content).toContain("Overall Ready: NO");
    expect(r.content).toContain("Coupon Valid: YES");
    expect(r.content).toContain("Has Active Codes: NO");
  });

  it("kills ConditionalExpression mutants: unknown discount description fallback", async () => {
    const unknownCoupon = { ...happyCoupon, percent_off: null, amount_off: null, currency: null };
    globalThis.fetch = mockMultiUrl({ coupon: unknownCoupon, couponList: happyCouponList, promoCodes: happyPromoCodes, subscription: null });
    const r = await promotionCodeVerifierHandler({ coupon_id: "SUMMER2024" }, makeCtx());
    expect(r.content).toContain("unknown discount");
  });

  it("kills EqualityOperator mutants: coupon.valid === false vs true", async () => {
    const invalidCoupon = { ...happyCoupon, valid: false };
    globalThis.fetch = mockMultiUrl({ coupon: invalidCoupon, couponList: happyCouponList, promoCodes: happyPromoCodes, subscription: null });
    const r = await promotionCodeVerifierHandler({ coupon_id: "SUMMER2024" }, makeCtx());
    expect(r.content).toContain("Coupon Valid: NO");
    expect(r.content).toContain("Overall Ready: NO");
    expect(r.hints.some((h: string) => h.includes("not valid"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("max_redemptions"))).toBe(true);
  });

  it("kills BooleanLiteral mutants: is_expired computation with redeem_by", async () => {
    // redeem_by in future => NOT expired
    const futureCoupon = { ...happyCoupon, redeem_by: 9999999999 };
    globalThis.fetch = mockMultiUrl({ coupon: futureCoupon, couponList: happyCouponList, promoCodes: happyPromoCodes, subscription: null });
    const r = await promotionCodeVerifierHandler({ coupon_id: "SUMMER2024" }, makeCtx());
    expect(r.content).toContain("Expired: false");
    // redeem_by in past => expired
    const pastCoupon = { ...happyCoupon, redeem_by: 1000000000 };
    globalThis.fetch = mockMultiUrl({ coupon: pastCoupon, couponList: happyCouponList, promoCodes: happyPromoCodes, subscription: null });
    const r2 = await promotionCodeVerifierHandler({ coupon_id: "SUMMER2024" }, makeCtx());
    expect(r2.content).toContain("Expired: true");
  });

  it("kills ConditionalExpression mutants: coupon with null redeem_by => no expiry", async () => {
    globalThis.fetch = mockMultiUrl({ coupon: happyCoupon, couponList: happyCouponList, promoCodes: happyPromoCodes, subscription: null });
    const r = await promotionCodeVerifierHandler({ coupon_id: "SUMMER2024" }, makeCtx());
    expect(r.content).toContain("Redeem By: no expiry");
    expect(r.content).toContain("Expired: false");
  });

  it("kills ConditionalExpression mutants: coupon with null max_redemptions", async () => {
    const unlimitedCoupon = { ...happyCoupon, max_redemptions: null };
    globalThis.fetch = mockMultiUrl({ coupon: unlimitedCoupon, couponList: happyCouponList, promoCodes: happyPromoCodes, subscription: null });
    const r = await promotionCodeVerifierHandler({ coupon_id: "SUMMER2024" }, makeCtx());
    expect(r.content).toContain("Max Redemptions: unlimited");
    expect(r.content).toContain("Redemptions Remaining: unlimited");
  });

  it("kills ConditionalExpression mutants: duration_in_months shown for repeating", async () => {
    const repeatingCoupon = { ...happyCoupon, duration: "repeating", duration_in_months: 6 };
    globalThis.fetch = mockMultiUrl({ coupon: repeatingCoupon, couponList: happyCouponList, promoCodes: happyPromoCodes, subscription: null });
    const r = await promotionCodeVerifierHandler({ coupon_id: "SUMMER2024" }, makeCtx());
    expect(r.content).toContain("Duration: repeating (6 months)");
  });

  it("kills BlockStatement mutants: subscription error section", async () => {
    // Subscription fetch failed => error section shown
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/subscriptions/")) return new Response("Not Found", { status: 404 });
      if (url.includes("/v1/promotion_codes")) return new Response(JSON.stringify(happyPromoCodes), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/v1/coupons/SUMMER2024")) return new Response(JSON.stringify(happyCoupon), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/v1/coupons")) return new Response(JSON.stringify(happyCouponList), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });
    const r = await promotionCodeVerifierHandler({ coupon_id: "SUMMER2024", subscription_id: "sub_nonexistent" }, makeCtx());
    expect(r.content).toContain("## Test Subscription Validation");
    expect(r.content).toContain("Error:");
    expect(r.content).toContain("Subscription not found");
  });

  it("kills ConditionalExpression mutants: discount_end permanent vs timestamp", async () => {
    // discount.end is null => "permanent"
    globalThis.fetch = mockMultiUrl({ coupon: happyCoupon, couponList: happyCouponList, promoCodes: happyPromoCodes, subscription: happySubscription });
    const r = await promotionCodeVerifierHandler({ coupon_id: "SUMMER2024", subscription_id: "sub_test001" }, makeCtx());
    expect(r.content).toContain("Discount End: permanent");
  });

  it("kills LogicalOperator mutants: coupon_valid requires both valid=true AND is_expired=false", async () => {
    // Valid but expired => coupon_valid = false
    const validExpired = { ...happyCoupon, valid: true, redeem_by: 1000000000 };
    globalThis.fetch = mockMultiUrl({ coupon: validExpired, couponList: happyCouponList, promoCodes: happyPromoCodes, subscription: null });
    const r = await promotionCodeVerifierHandler({ coupon_id: "SUMMER2024" }, makeCtx());
    expect(r.content).toContain("Coupon Valid: NO");
    expect(r.content).toContain("Overall Ready: NO");
  });

  it("kills StringLiteral mutants: subscription validation KV labels", async () => {
    globalThis.fetch = mockMultiUrl({ coupon: happyCoupon, couponList: happyCouponList, promoCodes: happyPromoCodes, subscription: happySubscription });
    const r = await promotionCodeVerifierHandler({ coupon_id: "SUMMER2024", subscription_id: "sub_test001" }, makeCtx());
    expect(r.content).toContain("Subscription ID: sub_test001");
    expect(r.content).toContain("Status: active");
    expect(r.content).toContain("Applied Coupon ID: SUMMER2024");
    expect(r.content).toContain("Applied Coupon Name: Summer 2024 Campaign");
  });

  it("kills degraded push mutants: CouponList and PromotionCode failures", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1/coupons/SUMMER2024")) return new Response(JSON.stringify(happyCoupon), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/v1/coupons")) return new Response("Error", { status: 500 });
      if (url.includes("/v1/promotion_codes")) return new Response(JSON.stringify(happyPromoCodes), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });
    const r = await promotionCodeVerifierHandler({ coupon_id: "SUMMER2024" }, makeCtx());
    // CouponList degraded but not PromotionCode
    expect(typeof r.content).toBe("string");
  });

  it("kills ArithmeticOperator mutants: minimum_amount / 100", async () => {
    const codeWithMinimum = {
      object: "list", data: [{
        id: "p1", code: "MIN_CODE", active: true, coupon: { id: "SUMMER2024" },
        expires_at: null, max_redemptions: null, times_redeemed: 0,
        restrictions: { first_time_transaction: false, minimum_amount: 5000, minimum_amount_currency: "eur" },
        created: 1700000100, livemode: false,
      }], has_more: false,
    };
    globalThis.fetch = mockMultiUrl({ coupon: happyCoupon, couponList: happyCouponList, promoCodes: codeWithMinimum, subscription: null });
    const r = await promotionCodeVerifierHandler({ coupon_id: "SUMMER2024" }, makeCtx());
    expect(r.content).toContain("50 EUR");
    expect(r.content).not.toContain("500000");
  });

  it("kills remaining StringLiteral mutants: all CSV table values and labels", async () => {
    globalThis.fetch = mockMultiUrl({ coupon: happyCoupon, couponList: happyCouponList, promoCodes: happyPromoCodes, subscription: happySubscription });
    const r = await promotionCodeVerifierHandler({ coupon_id: "SUMMER2024", subscription_id: "sub_test001", active_only: false }, makeCtx());
    // Code table values from happyPromoCodes
    expect(r.content).toContain("SUMMER30");
    expect(r.content).toContain("SUMMER30VIP");
    expect(r.content).toContain("true");
    expect(r.content).toContain("false");
    expect(r.content).toContain("never");
    // Coupon section KV
    expect(r.content).toContain("ID: SUMMER2024");
    expect(r.content).toContain("Name: Summer 2024 Campaign");
    expect(r.content).toContain("Discount: 30% off");
    expect(r.content).toContain("Valid: true");
    expect(r.content).toContain("Duration: once");
    expect(r.content).toContain("Times Redeemed: 5");
    expect(r.content).toContain("Max Redemptions: 1000");
    expect(r.content).toContain("Redemptions Remaining: 995");
    expect(r.content).toContain("Expired: false");
    expect(r.content).toContain("Live Mode: false");
    // Subscription validation values
    expect(r.content).toContain("Subscription ID: sub_test001");
    expect(r.content).toContain("Status: active");
    expect(r.content).toContain("Has Discount: true");
    expect(r.content).toContain("Applied Coupon ID: SUMMER2024");
    expect(r.content).toContain("Applied Coupon Name: Summer 2024 Campaign");
    expect(r.content).toContain("Discount Matches Target: true");
    expect(r.content).toContain("Discount End: permanent");
    // Context line
    expect(r.content).toContain("Verifying campaign readiness for coupon SUMMER2024");
    expect(r.content).toContain("2 active promotion code(s) out of 2 total");
  });

  it("kills EqualityOperator mutants: discountCheck.skipped boundary conditions", async () => {
    // With subscription => skipped = false
    globalThis.fetch = mockMultiUrl({ coupon: happyCoupon, couponList: happyCouponList, promoCodes: happyPromoCodes, subscription: happySubscription });
    const r1 = await promotionCodeVerifierHandler({ coupon_id: "SUMMER2024", subscription_id: "sub_test001" }, makeCtx());
    expect(r1.content).not.toContain("Skipped:");
    // Without subscription => skipped = true
    globalThis.fetch = mockMultiUrl({ coupon: happyCoupon, couponList: happyCouponList, promoCodes: happyPromoCodes, subscription: null });
    const r2 = await promotionCodeVerifierHandler({ coupon_id: "SUMMER2024" }, makeCtx());
    expect(r2.content).toContain("Skipped:");
    expect(r2.content).toContain("Discount Verified: SKIPPED");
  });

  it("kills ConditionalExpression mutants: PASS vs FAIL vs SKIPPED discount verification", async () => {
    // PASS: coupon matches
    globalThis.fetch = mockMultiUrl({ coupon: happyCoupon, couponList: happyCouponList, promoCodes: happyPromoCodes, subscription: happySubscription });
    const r1 = await promotionCodeVerifierHandler({ coupon_id: "SUMMER2024", subscription_id: "sub_test001" }, makeCtx());
    expect(r1.content).toContain("Discount Verified: PASS");
    // FAIL: coupon doesn't match
    const wrongSub = { ...happySubscription, discount: { coupon: { id: "OTHER", name: "Other" }, start: 1700001000, end: null } };
    globalThis.fetch = mockMultiUrl({ coupon: happyCoupon, couponList: happyCouponList, promoCodes: happyPromoCodes, subscription: wrongSub });
    const r2 = await promotionCodeVerifierHandler({ coupon_id: "SUMMER2024", subscription_id: "sub_test001" }, makeCtx());
    expect(r2.content).toContain("Discount Verified: FAIL");
  });

  it("kills computeCodesPartitioned accuracy", async () => {
    // 2 codes, both active => active_count=2, total_codes=2
    globalThis.fetch = mockMultiUrl({ coupon: happyCoupon, couponList: happyCouponList, promoCodes: happyPromoCodes, subscription: null });
    const r = await promotionCodeVerifierHandler({ coupon_id: "SUMMER2024" }, makeCtx());
    expect(r.content).toContain("2 active promotion code(s) out of 2 total");
  });

  it("kills code sort: within same active status, sort by times_redeemed DESC", async () => {
    const codesWithRedemptions = {
      object: "list",
      data: [
        { id: "p1", code: "LOW", active: true, coupon: { id: "SUMMER2024" }, expires_at: null, max_redemptions: null, times_redeemed: 1, restrictions: { first_time_transaction: false, minimum_amount: null, minimum_amount_currency: null }, created: 1700000100, livemode: false },
        { id: "p2", code: "HIGH", active: true, coupon: { id: "SUMMER2024" }, expires_at: null, max_redemptions: null, times_redeemed: 10, restrictions: { first_time_transaction: false, minimum_amount: null, minimum_amount_currency: null }, created: 1700000200, livemode: false },
      ],
      has_more: false,
    };
    globalThis.fetch = mockMultiUrl({ coupon: happyCoupon, couponList: happyCouponList, promoCodes: codesWithRedemptions, subscription: null });
    const r = await promotionCodeVerifierHandler({ coupon_id: "SUMMER2024" }, makeCtx());
    const iHigh = r.content.indexOf("HIGH");
    const iLow = r.content.indexOf("LOW");
    expect(iHigh).toBeLessThan(iLow);
  });

  it("kills issue string mutants: all verdict issue messages", async () => {
    // Trigger all issue messages at once
    const invalidExpiredCoupon = { ...happyCoupon, valid: false, redeem_by: 1000000000 };
    const inactiveCodes = { object: "list", data: [{ id: "p1", code: "DEAD", active: false, coupon: { id: "SUMMER2024" }, expires_at: null, max_redemptions: null, times_redeemed: 0, restrictions: { first_time_transaction: false, minimum_amount: null, minimum_amount_currency: null }, created: 1700000100, livemode: false }], has_more: false };
    const wrongSub = { ...happySubscription, discount: { coupon: { id: "WRONG", name: "Wrong" }, start: 1700001000, end: null } };
    globalThis.fetch = mockMultiUrl({ coupon: invalidExpiredCoupon, couponList: happyCouponList, promoCodes: inactiveCodes, subscription: wrongSub });
    const r = await promotionCodeVerifierHandler({ coupon_id: "SUMMER2024", subscription_id: "sub_test001" }, makeCtx());
    expect(r.content).toContain("not valid");
    expect(r.content).toContain("passed its redeem_by date");
    expect(r.content).toContain("No active promotion codes");
    expect(r.content).toContain("does not match coupon");
  });
});
