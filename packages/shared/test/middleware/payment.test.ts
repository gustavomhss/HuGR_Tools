import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  checkSubscription,
  clearSubscriptionCache,
} from "../../src/middleware/payment.js";
import { TIER_QUOTAS, STRIPE_CACHE_TTL_MS } from "../../src/constants.js";
import type { User } from "../../src/types/index.js";

// ============================================================
// checkSubscription — comprehensive coverage of every branch
// in payment.ts (closes F-MUT-02)
// ============================================================

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: "user-001",
    email: "test@example.com",
    tier: "free",
    apiKey: "a".repeat(32),
    appKey: "b".repeat(40),
    ...overrides,
  };
}

// A minimal Stripe-like response for a given tier lookup_key
function stripeResponse(lookupKey: string, status = "active", periodEnd?: number) {
  const validUntil = periodEnd ?? Math.floor(Date.now() / 1000) + 30 * 24 * 3600;
  return {
    data: [
      {
        subscriptions: {
          data: [
            {
              status,
              current_period_end: validUntil,
              items: {
                data: [{ price: { lookup_key: lookupKey } }],
              },
            },
          ],
        },
      },
    ],
  };
}

// ============================================================
// No-Stripe mode (dev / self-hosted): trusts token tier
// ============================================================

describe("checkSubscription — no Stripe key (dev mode)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-05-30T00:00:00Z"));
    clearSubscriptionCache();
  });

  afterEach(() => {
    vi.useRealTimers();
    clearSubscriptionCache();
  });

  it("returns free tier subscription for a free user", async () => {
    const user = makeUser({ tier: "free" });
    const sub = await checkSubscription(user, {});
    expect(sub.tier).toBe("free");
    expect(sub.callsRemaining).toBe(TIER_QUOTAS.free);
  });

  it("returns pro tier subscription for a pro user", async () => {
    const user = makeUser({ tier: "pro" });
    const sub = await checkSubscription(user, {});
    expect(sub.tier).toBe("pro");
    expect(sub.callsRemaining).toBe(TIER_QUOTAS.pro);
  });

  it("returns team tier subscription for a team user", async () => {
    const user = makeUser({ tier: "team" });
    const sub = await checkSubscription(user, {});
    expect(sub.tier).toBe("team");
    expect(sub.callsRemaining).toBe(TIER_QUOTAS.team);
  });

  it("returns enterprise tier subscription for an enterprise user", async () => {
    const user = makeUser({ tier: "enterprise" });
    const sub = await checkSubscription(user, {});
    expect(sub.tier).toBe("enterprise");
    expect(sub.callsRemaining).toBe(TIER_QUOTAS.enterprise);
  });

  it("sets validUntil to 0 in dev mode", async () => {
    const user = makeUser({ tier: "pro" });
    const sub = await checkSubscription(user, {});
    expect(sub.validUntil).toBe(0);
  });

  it("works when env is omitted entirely", async () => {
    const user = makeUser({ tier: "free" });
    const sub = await checkSubscription(user);
    expect(sub.tier).toBe("free");
    expect(sub.callsRemaining).toBe(TIER_QUOTAS.free);
  });
});

// ============================================================
// Caching (5-min TTL)
// ============================================================

describe("checkSubscription — cache behaviour", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-05-30T00:00:00Z"));
    clearSubscriptionCache();
  });

  afterEach(() => {
    vi.useRealTimers();
    clearSubscriptionCache();
  });

  it("returns cached result within TTL window", async () => {
    const user = makeUser({ tier: "pro" });
    // Prime the cache
    const first = await checkSubscription(user, {});
    // Change the user's tier in-memory (should NOT affect cached result)
    const userChanged = { ...user, tier: "free" as const };
    // Still within TTL
    const second = await checkSubscription(userChanged, {});
    // Cache is keyed by user.id, so same user.id returns the same cached subscription
    expect(second.tier).toBe(first.tier);
  });

  it("fetches fresh data after TTL expires", async () => {
    const user = makeUser({ id: "ttl-user", tier: "free" });
    await checkSubscription(user, {});
    // Advance past TTL
    vi.setSystemTime(new Date(Date.now() + STRIPE_CACHE_TTL_MS + 1));
    // Now change tier and verify it is picked up
    const updatedUser = { ...user, tier: "pro" as const };
    const sub = await checkSubscription(updatedUser, {});
    expect(sub.tier).toBe("pro");
  });

  it("does not re-fetch while within TTL", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify(stripeResponse("hugr_pro")), { status: 200 }),
    );
    const user = makeUser({ id: "cache-spy-user", tier: "free" });
    const env = { STRIPE_SECRET_KEY: "sk_test_xxx" };
    await checkSubscription(user, env);
    // Advance to just before TTL
    vi.setSystemTime(new Date(Date.now() + STRIPE_CACHE_TTL_MS - 1000));
    await checkSubscription(user, env);
    // Stripe should only have been called once
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    fetchSpy.mockRestore();
  });
});

// ============================================================
// Stripe integration — successful responses
// ============================================================

describe("checkSubscription — Stripe active subscriptions", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-05-30T00:00:00Z"));
    clearSubscriptionCache();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    clearSubscriptionCache();
  });

  async function fetchStripe(lookupKey: string) {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify(stripeResponse(lookupKey)), { status: 200 }),
    );
    const user = makeUser({ id: `stripe-${lookupKey}` });
    return checkSubscription(user, { STRIPE_SECRET_KEY: "sk_test_xxx" });
  }

  it("maps hugr_pro lookup_key → pro tier", async () => {
    const sub = await fetchStripe("hugr_pro");
    expect(sub.tier).toBe("pro");
    expect(sub.callsRemaining).toBe(TIER_QUOTAS.pro);
  });

  it("maps pro lookup_key → pro tier", async () => {
    const sub = await fetchStripe("pro");
    expect(sub.tier).toBe("pro");
  });

  it("maps hugr_team lookup_key → team tier", async () => {
    const sub = await fetchStripe("hugr_team");
    expect(sub.tier).toBe("team");
    expect(sub.callsRemaining).toBe(TIER_QUOTAS.team);
  });

  it("maps team lookup_key → team tier", async () => {
    const sub = await fetchStripe("team");
    expect(sub.tier).toBe("team");
  });

  it("maps hugr_enterprise lookup_key → enterprise tier", async () => {
    const sub = await fetchStripe("hugr_enterprise");
    expect(sub.tier).toBe("enterprise");
    expect(sub.callsRemaining).toBe(TIER_QUOTAS.enterprise);
  });

  it("maps enterprise lookup_key → enterprise tier", async () => {
    const sub = await fetchStripe("enterprise");
    expect(sub.tier).toBe("enterprise");
  });

  it("maps unknown lookup_key → free tier", async () => {
    const sub = await fetchStripe("unknown_plan");
    expect(sub.tier).toBe("free");
  });

  it("sets validUntil from current_period_end (converted ms)", async () => {
    const periodEnd = Math.floor(Date.now() / 1000) + 86400;
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify(stripeResponse("hugr_pro", "active", periodEnd)),
        { status: 200 },
      ),
    );
    const user = makeUser({ id: "period-end-user" });
    const sub = await checkSubscription(user, { STRIPE_SECRET_KEY: "sk_test_xxx" });
    expect(sub.validUntil).toBe(periodEnd * 1000);
  });
});

// ============================================================
// Stripe integration — graceful degradation
// ============================================================

describe("checkSubscription — Stripe degradation paths", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-05-30T00:00:00Z"));
    clearSubscriptionCache();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    clearSubscriptionCache();
  });

  it("falls back to free tier when Stripe returns non-ok status", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("Internal Server Error", { status: 500 }),
    );
    const user = makeUser({ id: "stripe-error-user" });
    const sub = await checkSubscription(user, { STRIPE_SECRET_KEY: "sk_test_xxx" });
    expect(sub.tier).toBe("free");
    expect(sub.callsRemaining).toBe(TIER_QUOTAS.free);
  });

  it("falls back to free tier when Stripe returns no customer data", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ data: [] }), { status: 200 }),
    );
    const user = makeUser({ id: "no-customer-user" });
    const sub = await checkSubscription(user, { STRIPE_SECRET_KEY: "sk_test_xxx" });
    expect(sub.tier).toBe("free");
  });

  it("falls back to free tier when subscription status is not active", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify(stripeResponse("hugr_pro", "canceled")),
        { status: 200 },
      ),
    );
    const user = makeUser({ id: "canceled-user" });
    const sub = await checkSubscription(user, { STRIPE_SECRET_KEY: "sk_test_xxx" });
    expect(sub.tier).toBe("free");
  });

  it("falls back to free tier when period has expired", async () => {
    const expiredPeriodEnd = Math.floor(Date.now() / 1000) - 1; // 1 second in the past
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify(stripeResponse("hugr_pro", "active", expiredPeriodEnd)),
        { status: 200 },
      ),
    );
    const user = makeUser({ id: "expired-user" });
    const sub = await checkSubscription(user, { STRIPE_SECRET_KEY: "sk_test_xxx" });
    expect(sub.tier).toBe("free");
  });

  it("falls back to free tier on network error (fetch throws)", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Network error"));
    const user = makeUser({ id: "network-error-user" });
    const sub = await checkSubscription(user, { STRIPE_SECRET_KEY: "sk_test_xxx" });
    expect(sub.tier).toBe("free");
    expect(sub.callsRemaining).toBe(TIER_QUOTAS.free);
  });

  it("free tier fallback always returns validUntil=0", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Network error"));
    const user = makeUser({ id: "fallback-validuntil-user" });
    const sub = await checkSubscription(user, { STRIPE_SECRET_KEY: "sk_test_xxx" });
    expect(sub.validUntil).toBe(0);
  });
});

// ============================================================
// clearSubscriptionCache helper
// ============================================================

describe("clearSubscriptionCache", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-05-30T00:00:00Z"));
    clearSubscriptionCache();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    clearSubscriptionCache();
  });

  it("evicts a cached entry so the next call re-fetches", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify(stripeResponse("hugr_pro")), { status: 200 }),
    );
    const user = makeUser({ id: "evict-user" });
    const env = { STRIPE_SECRET_KEY: "sk_test_xxx" };
    await checkSubscription(user, env);
    // Cache is populated — only 1 Stripe call so far
    clearSubscriptionCache();
    await checkSubscription(user, env);
    // After clearing, a second Stripe call is made
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    fetchSpy.mockRestore();
  });
});
