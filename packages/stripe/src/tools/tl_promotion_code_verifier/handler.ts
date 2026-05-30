import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { PromotionCodeVerifierInput } from "./schema.js";
import type {
  PromotionCodeVerifierParams,
  CouponResponse,
  CouponListItem,
  PromotionCode,
  SubscriptionResponse,
  StripeListResponse,
  CouponConfig,
  CodesPartitioned,
  CodeSummary,
  SubscriptionDiscountCheck,
  ReadinessVerdict,
} from "./types.js";
import { formatCSV } from "../../adapter/stripe-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/stripe-output.js";
import { noDataError, validateRequiredString} from "../../adapter/stripe-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchCoupon(
  ctx: ToolContext<StripeClient>,
  couponId: string,
): Promise<CouponResponse> {
  return ctx.provider.get<CouponResponse>(`/v1/coupons/${couponId}`, {});
}

async function fetchCouponList(
  ctx: ToolContext<StripeClient>,
): Promise<StripeListResponse<CouponListItem>> {
  return ctx.provider.get<StripeListResponse<CouponListItem>>("/v1/coupons", { limit: "10" });
}

async function fetchPromotionCodes(
  ctx: ToolContext<StripeClient>,
  params: PromotionCodeVerifierParams,
): Promise<StripeListResponse<PromotionCode>> {
  const qp: Record<string, string> = {
    coupon: params.coupon_id,
    limit: "100",
  };
  if (params.active_only != null) qp["active"] = String(params.active_only);
  return ctx.provider.get<StripeListResponse<PromotionCode>>("/v1/promotion_codes", qp);
}

async function fetchSubscription(
  ctx: ToolContext<StripeClient>,
  subscriptionId: string,
): Promise<SubscriptionResponse> {
  return ctx.provider.get<SubscriptionResponse>(`/v1/subscriptions/${subscriptionId}`, {});
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeCouponConfig(coupon: CouponResponse): CouponConfig {
  let discount_description: string;
  if (coupon.percent_off != null) {
    discount_description = `${coupon.percent_off}% off`;
  } else if (coupon.amount_off != null && coupon.currency != null) {
    discount_description = `${coupon.amount_off / 100} ${coupon.currency.toUpperCase()} off`;
  } else {
    discount_description = "unknown discount";
  }
  const is_expired = coupon.redeem_by !== null && coupon.redeem_by < Date.now() / 1000;
  const redemptions_remaining =
    coupon.max_redemptions !== null ? coupon.max_redemptions - coupon.times_redeemed : null;
  return {
    id: coupon.id,
    name: coupon.name,
    valid: coupon.valid,
    amount_off: coupon.amount_off,
    percent_off: coupon.percent_off,
    currency: coupon.currency,
    duration: coupon.duration,
    duration_in_months: coupon.duration_in_months,
    max_redemptions: coupon.max_redemptions,
    times_redeemed: coupon.times_redeemed,
    redeem_by: coupon.redeem_by,
    applies_to: coupon.applies_to,
    livemode: coupon.livemode,
    created: coupon.created,
    discount_description,
    is_expired,
    redemptions_remaining,
  };
}

function computeCodesPartitioned(codes: PromotionCode[]): CodesPartitioned {
  const active_codes = codes.filter((c) => c.active);
  return {
    active_count: active_codes.length,
    total_codes: codes.length,
  };
}

function computeCodesSummary(codes: PromotionCode[]): CodeSummary[] {
  const summaries = codes.map((code) => {
    const redemptions_remaining =
      code.max_redemptions !== null ? code.max_redemptions - code.times_redeemed : null;
    const expires_at =
      code.expires_at !== null
        ? new Date(code.expires_at * 1000).toISOString()
        : "never";
    const minimum_amount =
      code.restrictions.minimum_amount !== null
        ? `${code.restrictions.minimum_amount / 100} ${(code.restrictions.minimum_amount_currency ?? "").toUpperCase()}`
        : null;
    return {
      code: code.code,
      active: code.active,
      times_redeemed: code.times_redeemed,
      redemptions_remaining,
      expires_at,
      first_time_only: code.restrictions.first_time_transaction,
      minimum_amount,
    };
  });
  return summaries.sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1;
    return b.times_redeemed - a.times_redeemed;
  });
}

function computeSubscriptionDiscountCheck(
  subscription: SubscriptionResponse | null,
  couponId: string,
  subscriptionId: string | null | undefined,
  fetchFailed: boolean,
): SubscriptionDiscountCheck {
  if (!subscriptionId) {
    return { skipped: true, reason: "No subscription_id provided" };
  }
  if (fetchFailed || subscription === null) {
    return {
      skipped: false,
      subscription_id: subscriptionId,
      subscription_status: null,
      has_discount: false,
      applied_coupon_id: null,
      applied_coupon_name: null,
      discount_matches_target: false,
      discount_end: null,
      error: "Subscription not found",
    };
  }
  const has_discount = subscription.discount !== null;
  const applied_coupon_id = subscription.discount?.coupon?.id ?? null;
  const applied_coupon_name = subscription.discount?.coupon?.name ?? null;
  const discount_matches_target = applied_coupon_id === couponId;
  const discount_end =
    subscription.discount?.end != null
      ? new Date(subscription.discount.end * 1000).toISOString()
      : "permanent";
  return {
    skipped: false,
    subscription_id: subscription.id,
    subscription_status: subscription.status,
    has_discount,
    applied_coupon_id,
    applied_coupon_name,
    discount_matches_target,
    discount_end,
  };
}

function computeReadinessVerdict(
  couponConfig: CouponConfig,
  codesPartitioned: CodesPartitioned,
  discountCheck: SubscriptionDiscountCheck,
  couponId: string,
): ReadinessVerdict {
  const coupon_valid = couponConfig.valid === true && couponConfig.is_expired === false;
  const has_active_codes = codesPartitioned.active_count > 0;
  let discount_verified: "PASS" | "FAIL" | "SKIPPED";
  if (discountCheck.skipped === true) {
    discount_verified = "SKIPPED";
  } else if (discountCheck.discount_matches_target === true) {
    discount_verified = "PASS";
  } else {
    discount_verified = "FAIL";
  }
  const overall_ready =
    coupon_valid && has_active_codes && (discountCheck.skipped === true || discountCheck.discount_matches_target === true);
  const issues: string[] = [];
  if (!couponConfig.valid) {
    issues.push(`Coupon ${couponId} is not valid — may have reached max_redemptions or been deactivated`);
  }
  if (couponConfig.is_expired) {
    issues.push(`Coupon ${couponId} has passed its redeem_by date and is no longer redeemable`);
  }
  if (!has_active_codes) {
    issues.push("No active promotion codes — customers cannot redeem the discount");
  }
  if (discountCheck.skipped === false && discountCheck.discount_matches_target === false) {
    if (discountCheck.error) {
      issues.push(`Subscription not found: ${discountCheck.subscription_id ?? "unknown"}`);
    } else {
      issues.push(`Discount on test subscription does not match coupon ${couponId}`);
    }
  }
  return { coupon_valid, has_active_codes, discount_verified, overall_ready, issues };
}

// ─── Output builders ─────────────────────────────────────────────

function buildVerdictSection(verdict: ReadinessVerdict): string {
  const lines = [
    `Overall Ready: ${verdict.overall_ready ? "YES" : "NO"}`,
    `Coupon Valid: ${verdict.coupon_valid ? "YES" : "NO"}`,
    `Has Active Codes: ${verdict.has_active_codes ? "YES" : "NO"}`,
    `Discount Verified: ${verdict.discount_verified}`,
    `Issues: ${verdict.issues.length === 0 ? "none" : verdict.issues.join("; ")}`,
  ];
  return `## Campaign Readiness Verdict\n${lines.join("\n")}`;
}

function buildCouponSection(config: CouponConfig): string {
  const lines = [
    `ID: ${config.id}`,
    `Name: ${config.name ?? "N/A"}`,
    `Discount: ${config.discount_description}`,
    `Valid: ${config.valid}`,
    `Duration: ${config.duration}${config.duration_in_months != null ? ` (${config.duration_in_months} months)` : ""}`,
    `Times Redeemed: ${config.times_redeemed}`,
    `Max Redemptions: ${config.max_redemptions ?? "unlimited"}`,
    `Redemptions Remaining: ${config.redemptions_remaining ?? "unlimited"}`,
    `Redeem By: ${config.redeem_by != null ? new Date(config.redeem_by * 1000).toISOString() : "no expiry"}`,
    `Expired: ${config.is_expired}`,
    `Live Mode: ${config.livemode}`,
  ];
  return `## Coupon Configuration\n${lines.join("\n")}`;
}

function buildCodesSection(summaries: CodeSummary[]): string {
  if (summaries.length === 0) return "## Promotion Code Status\nNo promotion codes found.";
  const headers = ["Code", "Active", "Times Redeemed", "Redemptions Remaining", "Expires At", "First Time Only", "Minimum Amount"];
  const rows: Record<string, string>[] = summaries.map((s) => ({
    "Code": s.code,
    "Active": String(s.active),
    "Times Redeemed": String(s.times_redeemed),
    "Redemptions Remaining": s.redemptions_remaining != null ? String(s.redemptions_remaining) : "unlimited",
    "Expires At": s.expires_at,
    "First Time Only": String(s.first_time_only),
    "Minimum Amount": s.minimum_amount ?? "none",
  }));
  return `## Promotion Code Status\n${formatCSV(headers, rows)}`;
}

function buildSubscriptionSection(check: SubscriptionDiscountCheck): string {
  if (check.skipped) {
    return `## Test Subscription Validation\nSkipped: ${check.reason ?? "no subscription_id provided"}`;
  }
  if (check.error) {
    return `## Test Subscription Validation\nError: ${check.error} (${check.subscription_id ?? "unknown"})`;
  }
  const lines = [
    `Subscription ID: ${check.subscription_id ?? "N/A"}`,
    `Status: ${check.subscription_status ?? "N/A"}`,
    `Has Discount: ${check.has_discount}`,
    `Applied Coupon ID: ${check.applied_coupon_id ?? "none"}`,
    `Applied Coupon Name: ${check.applied_coupon_name ?? "none"}`,
    `Discount Matches Target: ${check.discount_matches_target}`,
    `Discount End: ${check.discount_end ?? "N/A"}`,
  ];
  return `## Test Subscription Validation\n${lines.join("\n")}`;
}

function buildHints(
  couponConfig: CouponConfig,
  codesPartitioned: CodesPartitioned,
  discountCheck: SubscriptionDiscountCheck,
  couponId: string,
): string[] {
  const hints: string[] = [
    "Coupon duration values: 'once' = first invoice only; 'repeating' = applies for duration_in_months billing cycles; 'forever' = applies to all invoices indefinitely.",
    "Promotion code active=false means customers cannot redeem it; check expires_at and max_redemptions for the cause.",
    "times_redeemed on the coupon tracks total redemptions across all promotion codes sharing this coupon.",
    "livemode=false indicates the coupon is in test mode — ensure you are checking the correct Stripe environment before launch.",
  ];
  if (couponConfig.valid === false) {
    hints.push(
      `Coupon ${couponId} is not valid — it may have reached max_redemptions (${couponConfig.times_redeemed}/${couponConfig.max_redemptions ?? "unlimited"}) or been manually deactivated.`,
    );
  }
  if (couponConfig.is_expired) {
    hints.push(
      `Coupon ${couponId} has passed its redeem_by date — it is no longer redeemable. Update the redeem_by field or create a new coupon before launch.`,
    );
  }
  if (codesPartitioned.active_count === 0 && codesPartitioned.total_codes > 0) {
    hints.push(
      `All ${codesPartitioned.total_codes} promotion code(s) for this coupon are inactive — no customers can redeem the discount. Activate at least one code before launching the campaign.`,
    );
  }
  if (codesPartitioned.total_codes === 0) {
    hints.push(
      `No promotion codes exist for coupon ${couponId} — customers need a promotion code to apply the coupon at checkout. Create at least one active promotion code before launch.`,
    );
  }
  if (
    discountCheck.skipped === false &&
    discountCheck.discount_matches_target === false &&
    discountCheck.has_discount === true &&
    !discountCheck.error
  ) {
    hints.push(
      `Test subscription has a discount applied but it references coupon '${discountCheck.applied_coupon_id ?? "unknown"}', not '${couponId}' — verify the correct coupon is attached.`,
    );
  }
  if (discountCheck.skipped === false && discountCheck.has_discount === false && !discountCheck.error) {
    hints.push(
      `No discount found on test subscription ${discountCheck.subscription_id ?? "unknown"} — the coupon has not been applied to this subscription yet.`,
    );
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const promotionCodeVerifierHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown>;
  validateRequiredString(p, "coupon_id");
  const params = rawParams as unknown as PromotionCodeVerifierParams;

  // Step 1: Fetch c2 (CRITICAL) — bail if coupon not found
  const coupon = await fetchCoupon(ctx, params.coupon_id);

  // Step 2: Fetch c1, c3, c4 in parallel (Promise.allSettled for resilience)
  const subFetch = params.subscription_id
    ? fetchSubscription(ctx, params.subscription_id)
    : Promise.resolve(null);
  const [r1, r3, r4] = await Promise.allSettled([
    fetchCouponList(ctx),
    fetchPromotionCodes(ctx, params),
    subFetch,
  ]);

  const promoCodes = r3.status === "fulfilled" ? r3.value.data : [];
  const subscription = r4.status === "fulfilled" ? r4.value : null;
  const degraded: string[] = [];
  if (r1.status === "rejected") degraded.push("CouponList");
  if (r3.status === "rejected") degraded.push("PromotionCode");

  if (promoCodes.length === 0 && r3.status === "rejected") {
    throw noDataError("PromotionCode", `coupon ${params.coupon_id}`);
  }

  // Step 3: Transform
  const couponConfig = computeCouponConfig(coupon);
  const codesPartitioned = computeCodesPartitioned(promoCodes);
  const codesSummary = computeCodesSummary(promoCodes);
  const subscriptionFetchFailed = params.subscription_id != null && r4.status === "rejected";
  const discountCheck = computeSubscriptionDiscountCheck(
    subscription,
    params.coupon_id,
    params.subscription_id,
    subscriptionFetchFailed,
  );
  const readinessVerdict = computeReadinessVerdict(
    couponConfig,
    codesPartitioned,
    discountCheck,
    params.coupon_id,
  );

  // Step 4: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = codesSummary.length;
  const shown = codesSummary.slice(0, maxResults);

  const contextLine = `Verifying campaign readiness for coupon ${params.coupon_id} — ${codesPartitioned.active_count} active promotion code(s) out of ${codesPartitioned.total_codes} total`;
  const content = [
    contextLine,
    buildVerdictSection(readinessVerdict),
    buildCouponSection(couponConfig),
    buildCodesSection(shown),
    buildSubscriptionSection(discountCheck),
  ].join("\n\n");

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, total, shown.length, 0,
  );

  // Step 5: Hints
  const hints = buildHints(couponConfig, codesPartitioned, discountCheck, params.coupon_id);
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};

void PromotionCodeVerifierInput;
