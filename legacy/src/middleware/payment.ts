// SS-016: Stripe/payment middleware — tier check, 5min subscription cache
// REQUIRE: user.id is valid, Stripe customer exists
// ENSURE: returns Subscription { tier, callsRemaining, validUntil }
// ENSURE: if expired, returns tier="free" with free limits
// INVARIANT: Stripe API called max once per 5 minutes per user (cached)

import type { User, Subscription, Tier } from "../types/index.js";
import { TIER_QUOTAS, STRIPE_CACHE_TTL_MS } from "../constants.js";

interface SubscriptionCache {
  subscription: Subscription;
  cachedAt: number;
}

const cache = new Map<string, SubscriptionCache>();

export interface PaymentEnv {
  STRIPE_SECRET_KEY?: string; // From Cloudflare Workers secrets (RF-SEC-006)
}

export async function checkSubscription(
  user: User,
  env?: PaymentEnv,
): Promise<Subscription> {
  // Check cache first (5 min TTL)
  const cached = cache.get(user.id);
  if (cached && Date.now() - cached.cachedAt < STRIPE_CACHE_TTL_MS) {
    return cached.subscription;
  }

  let subscription: Subscription;

  const stripeKey = env?.STRIPE_SECRET_KEY;
  if (!stripeKey) {
    // No Stripe configured — trust token tier (dev mode / self-hosted)
    subscription = {
      tier: user.tier,
      callsRemaining: TIER_QUOTAS[user.tier],
      validUntil: 0,
    };
  } else {
    subscription = await fetchStripeSubscription(user.id, stripeKey);
  }

  // Cache the result
  cache.set(user.id, {
    subscription,
    cachedAt: Date.now(),
  });

  return subscription;
}

async function fetchStripeSubscription(
  userId: string,
  stripeKey: string,
): Promise<Subscription> {
  try {
    const res = await fetch(
      `https://api.stripe.com/v1/customers/search?query=metadata['user_id']:'${userId}'`,
      {
        headers: {
          Authorization: `Bearer ${stripeKey}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
      },
    );

    if (!res.ok) {
      // Stripe error — fallback to free tier (graceful degradation)
      return freeTierSubscription();
    }

    const data = (await res.json()) as {
      data?: Array<{
        subscriptions?: {
          data?: Array<{
            status?: string;
            current_period_end?: number;
            items?: {
              data?: Array<{ price?: { lookup_key?: string } }>;
            };
          }>;
        };
      }>;
    };

    const customer = data.data?.[0];
    const sub = customer?.subscriptions?.data?.[0];

    if (!sub || sub.status !== "active") {
      return freeTierSubscription();
    }

    const tier = mapPriceTier(sub.items?.data?.[0]?.price?.lookup_key);
    const validUntil = (sub.current_period_end ?? 0) * 1000;

    if (Date.now() > validUntil) {
      return freeTierSubscription();
    }

    return {
      tier,
      callsRemaining: TIER_QUOTAS[tier], // Reset daily by rate limiter
      validUntil,
    };
  } catch {
    // Network error — fallback to free tier
    return freeTierSubscription();
  }
}

function mapPriceTier(lookupKey?: string): Tier {
  switch (lookupKey) {
    case "hugr_pro":
    case "pro":
      return "pro";
    case "hugr_team":
    case "team":
      return "team";
    case "hugr_enterprise":
    case "enterprise":
      return "enterprise";
    default:
      return "free";
  }
}

function freeTierSubscription(): Subscription {
  return {
    tier: "free",
    callsRemaining: TIER_QUOTAS.free,
    validUntil: 0,
  };
}

// For testing
export function clearSubscriptionCache(): void {
  cache.clear();
}
