// MRR normalization for Stripe subscriptions (minor units, per currency).
import type { StripePrice, StripeSubscription } from "./types.js";

/** Months per billing interval. */
export function monthlyFactor(interval: string, count: number): number {
  const c = Math.max(1, count);
  switch (interval) {
    case "day":
      return 365 / 12 / c;
    case "week":
      return 52 / 12 / c;
    case "month":
      return 1 / c;
    case "year":
      return 1 / (12 * c);
    default:
      return 1 / c;
  }
}

export interface SubscriptionMrr {
  /** Monthly recurring revenue in minor units, after discounts. */
  mrr: number;
  /** Before discounts. */
  gross_mrr: number;
  currency: string;
  /** Items whose amount is unknown (metered / tiered without unit_amount). */
  unpriced_items: number;
  plan: string;
}

function planLabel(p: StripePrice): string {
  if (p.nickname) return p.nickname;
  if (p.product && typeof p.product === "object" && p.product.name) return p.product.name;
  return p.id;
}

/**
 * MRR = Σ unit_amount × quantity × monthlyFactor(interval)  then discount:
 *   percent_off → × (1 − p/100);  amount_off (per invoice) → − amount_off × monthlyFactor(first item interval)
 */
export function subscriptionMrr(sub: StripeSubscription): SubscriptionMrr {
  let gross = 0;
  let unpriced = 0;
  let firstFactor = 1;
  sub.items.data.forEach((it, idx) => {
    const p = it.price;
    const f = p.recurring ? monthlyFactor(p.recurring.interval, p.recurring.interval_count) : 0;
    if (idx === 0) firstFactor = f || 1;
    if (p.unit_amount === null || p.unit_amount === undefined || !p.recurring) {
      unpriced++;
      return;
    }
    gross += p.unit_amount * (it.quantity ?? 1) * f;
  });
  let net = gross;
  const coupon = sub.discount?.coupon;
  if (coupon && coupon.duration !== "once") {
    if (coupon.percent_off) net = gross * (1 - coupon.percent_off / 100);
    else if (coupon.amount_off) net = Math.max(0, gross - coupon.amount_off * firstFactor);
  }
  const first = sub.items.data[0]?.price;
  return {
    mrr: Math.round(net),
    gross_mrr: Math.round(gross),
    currency: (sub.currency || first?.currency || "usd").toLowerCase(),
    unpriced_items: unpriced,
    plan: first ? planLabel(first) : "unknown",
  };
}
