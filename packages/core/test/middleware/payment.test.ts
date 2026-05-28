import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  checkSubscription,
  clearSubscriptionCache,
} from "../../src/middleware/payment.js";
import { TIER_QUOTAS, STRIPE_CACHE_TTL_MS } from "../../src/constants.js";
import type { User } from "../../src/types/index.js";

// === Fixtures ===
const VALID_API_KEY = "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6";
const VALID_APP_KEY = "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0";

function makeUser(overrides?: Partial<User>): User {
  return {
    id: "user-123",
    email: "test@example.com",
    tier: "pro",
    apiKey: VALID_API_KEY,
    appKey: VALID_APP_KEY,
    ...overrides,
  };
}

function makeStripeResponse(opts: {
  status?: string;
  lookupKey?: string;
  periodEnd?: number;
}): object {
  return {
    data: [
      {
        subscriptions: {
          data: [
            {
              status: opts.status ?? "active",
              current_period_end: opts.periodEnd ?? Math.floor(Date.now() / 1000) + 86400,
              items: {
                data: [
                  {
                    price: {
                      lookup_key: opts.lookupKey ?? "hugr_pro",
                    },
                  },
                ],
              },
            },
          ],
        },
      },
    ],
  };
}

const mockFetch = vi.fn();

beforeEach(() => {
  clearSubscriptionCache();
  vi.stubGlobal("fetch", mockFetch);
  mockFetch.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("checkSubscription", () => {
  describe("token tier without Stripe", () => {
    it("trusts user token tier when no STRIPE_SECRET_KEY is configured", async () => {
      const user = makeUser({ tier: "pro" });
      const sub = await checkSubscription(user);

      expect(sub.tier).toBe("pro");
      expect(sub.callsRemaining).toBe(TIER_QUOTAS.pro);
      expect(sub.validUntil).toBe(0);
    });

    it("returns free tier for free-tier user when env is undefined", async () => {
      const user = makeUser({ tier: "free" });
      const sub = await checkSubscription(user, undefined);

      expect(sub.tier).toBe("free");
      expect(sub.callsRemaining).toBe(TIER_QUOTAS.free);
    });

    it("trusts token tier when env has empty STRIPE_SECRET_KEY", async () => {
      const user = makeUser({ tier: "team" });
      const sub = await checkSubscription(user, { STRIPE_SECRET_KEY: "" });

      expect(sub.tier).toBe("team");
      expect(sub.callsRemaining).toBe(TIER_QUOTAS.team);
    });

    it("does not call fetch when Stripe key is absent", async () => {
      const user = makeUser();
      await checkSubscription(user);

      expect(mockFetch).not.toHaveBeenCalled();
    });
  });

  describe("valid Stripe subscription", () => {
    const env = { STRIPE_SECRET_KEY: "sk_test_abc123" };

    it("returns pro tier for hugr_pro lookup key", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => makeStripeResponse({ lookupKey: "hugr_pro" }),
      });

      const user = makeUser();
      const sub = await checkSubscription(user, env);

      expect(sub.tier).toBe("pro");
      expect(sub.callsRemaining).toBe(TIER_QUOTAS.pro);
    });

    it("returns team tier for hugr_team lookup key", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => makeStripeResponse({ lookupKey: "hugr_team" }),
      });

      const user = makeUser();
      const sub = await checkSubscription(user, env);

      expect(sub.tier).toBe("team");
      expect(sub.callsRemaining).toBe(TIER_QUOTAS.team);
    });

    it("returns enterprise tier for hugr_enterprise lookup key", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => makeStripeResponse({ lookupKey: "hugr_enterprise" }),
      });

      const user = makeUser();
      const sub = await checkSubscription(user, env);

      expect(sub.tier).toBe("enterprise");
      expect(sub.callsRemaining).toBe(TIER_QUOTAS.enterprise);
    });

    it("returns pro tier for shorthand 'pro' lookup key", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => makeStripeResponse({ lookupKey: "pro" }),
      });

      const user = makeUser();
      const sub = await checkSubscription(user, env);

      expect(sub.tier).toBe("pro");
    });

    it("returns team tier for shorthand 'team' lookup key", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => makeStripeResponse({ lookupKey: "team" }),
      });

      const user = makeUser();
      const sub = await checkSubscription(user, env);

      expect(sub.tier).toBe("team");
    });

    it("returns enterprise tier for shorthand 'enterprise' lookup key", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => makeStripeResponse({ lookupKey: "enterprise" }),
      });

      const user = makeUser();
      const sub = await checkSubscription(user, env);

      expect(sub.tier).toBe("enterprise");
    });

    it("returns correct validUntil from Stripe period end", async () => {
      const periodEnd = Math.floor(Date.now() / 1000) + 86400; // +24h
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => makeStripeResponse({ lookupKey: "hugr_pro", periodEnd }),
      });

      const user = makeUser();
      const sub = await checkSubscription(user, env);

      expect(sub.validUntil).toBe(periodEnd * 1000);
    });

    it("sends correct Authorization header to Stripe API", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => makeStripeResponse({ lookupKey: "hugr_pro" }),
      });

      const user = makeUser({ id: "user-stripe-test" });
      await checkSubscription(user, env);

      expect(mockFetch).toHaveBeenCalledTimes(1);
      const [url, options] = mockFetch.mock.calls[0]!;
      expect(url).toContain("api.stripe.com");
      expect(url).toContain("user-stripe-test");
      expect(options.headers.Authorization).toBe("Bearer sk_test_abc123");
    });
  });

  describe("Stripe error handling / graceful degradation", () => {
    const env = { STRIPE_SECRET_KEY: "sk_test_abc123" };

    it("returns free tier when Stripe returns non-ok response", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 500,
      });

      const user = makeUser();
      const sub = await checkSubscription(user, env);

      expect(sub.tier).toBe("free");
      expect(sub.callsRemaining).toBe(TIER_QUOTAS.free);
    });

    it("returns free tier when fetch throws a network error", async () => {
      mockFetch.mockRejectedValueOnce(new Error("ECONNREFUSED"));

      const user = makeUser();
      const sub = await checkSubscription(user, env);

      expect(sub.tier).toBe("free");
      expect(sub.callsRemaining).toBe(TIER_QUOTAS.free);
    });

    it("returns free tier when subscription status is not active", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => makeStripeResponse({ status: "canceled", lookupKey: "hugr_pro" }),
      });

      const user = makeUser();
      const sub = await checkSubscription(user, env);

      expect(sub.tier).toBe("free");
    });

    it("returns free tier when subscription has expired (past period end)", async () => {
      const pastPeriodEnd = Math.floor(Date.now() / 1000) - 3600; // 1h ago
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () =>
          makeStripeResponse({ lookupKey: "hugr_pro", periodEnd: pastPeriodEnd }),
      });

      const user = makeUser();
      const sub = await checkSubscription(user, env);

      expect(sub.tier).toBe("free");
    });

    it("returns free tier when customer has no subscriptions", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ data: [{ subscriptions: { data: [] } }] }),
      });

      const user = makeUser();
      const sub = await checkSubscription(user, env);

      expect(sub.tier).toBe("free");
    });

    it("returns free tier when no customer found", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ data: [] }),
      });

      const user = makeUser();
      const sub = await checkSubscription(user, env);

      expect(sub.tier).toBe("free");
    });

    it("returns free tier for unknown lookup key", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => makeStripeResponse({ lookupKey: "unknown_plan" }),
      });

      const user = makeUser();
      const sub = await checkSubscription(user, env);

      expect(sub.tier).toBe("free");
    });
  });

  describe("subscription cache (5 min TTL)", () => {
    const env = { STRIPE_SECRET_KEY: "sk_test_abc123" };

    it("caches subscription and returns cached result on second call", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => makeStripeResponse({ lookupKey: "hugr_pro" }),
      });

      const user = makeUser();

      const sub1 = await checkSubscription(user, env);
      const sub2 = await checkSubscription(user, env);

      expect(sub1.tier).toBe("pro");
      expect(sub2.tier).toBe("pro");
      // fetch should only be called once — second call hits cache
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it("uses separate cache entries per user ID", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => makeStripeResponse({ lookupKey: "hugr_pro" }),
      });
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => makeStripeResponse({ lookupKey: "hugr_team" }),
      });

      const userA = makeUser({ id: "user-a" });
      const userB = makeUser({ id: "user-b" });

      const subA = await checkSubscription(userA, env);
      const subB = await checkSubscription(userB, env);

      expect(subA.tier).toBe("pro");
      expect(subB.tier).toBe("team");
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    it("refreshes cache after TTL expires", async () => {
      vi.useFakeTimers();

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => makeStripeResponse({ lookupKey: "hugr_pro" }),
      });
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => makeStripeResponse({ lookupKey: "hugr_team" }),
      });

      const user = makeUser();

      const sub1 = await checkSubscription(user, env);
      expect(sub1.tier).toBe("pro");
      expect(mockFetch).toHaveBeenCalledTimes(1);

      // Advance time past the 5-minute TTL
      vi.advanceTimersByTime(STRIPE_CACHE_TTL_MS + 1);

      const sub2 = await checkSubscription(user, env);
      expect(sub2.tier).toBe("team");
      expect(mockFetch).toHaveBeenCalledTimes(2);

      vi.useRealTimers();
    });

    it("serves cache within TTL even if less than 5 minutes", async () => {
      vi.useFakeTimers();

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => makeStripeResponse({ lookupKey: "hugr_pro" }),
      });

      const user = makeUser();

      await checkSubscription(user, env);
      // Advance 2 minutes — still within 5 min TTL
      vi.advanceTimersByTime(2 * 60 * 1000);

      await checkSubscription(user, env);
      // Should still be one fetch call
      expect(mockFetch).toHaveBeenCalledTimes(1);

      vi.useRealTimers();
    });

    it("clearSubscriptionCache forces re-fetch", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => makeStripeResponse({ lookupKey: "hugr_pro" }),
      });
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => makeStripeResponse({ lookupKey: "hugr_enterprise" }),
      });

      const user = makeUser();

      const sub1 = await checkSubscription(user, env);
      expect(sub1.tier).toBe("pro");

      clearSubscriptionCache();

      const sub2 = await checkSubscription(user, env);
      expect(sub2.tier).toBe("enterprise");
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });
  });
});
