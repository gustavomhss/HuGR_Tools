import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { RateLimitManager } from "../../src/datadog/rateLimitManager.js";
import { RATE_LIMITS } from "../../src/constants.js";

describe("RateLimitManager", () => {
  let rlm: RateLimitManager;
  const USER_ID = "user-123";

  beforeEach(() => {
    vi.useFakeTimers();
    rlm = new RateLimitManager();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // ──────────────────────────────────────────────
  // Initial state — allows calls
  // ──────────────────────────────────────────────

  describe("initial state", () => {
    it("allows calls when no prior usage recorded", () => {
      expect(rlm.canCall("metrics", USER_ID)).toBe(true);
    });

    it("getRemainingCalls returns full limit with no usage", () => {
      expect(rlm.getRemainingCalls("metrics", USER_ID)).toBe(RATE_LIMITS.metrics);
    });

    it("getResetTime returns undefined with no usage", () => {
      expect(rlm.getResetTime("metrics", USER_ID)).toBeUndefined();
    });
  });

  // ──────────────────────────────────────────────
  // Per-API rate limits from constants
  // ──────────────────────────────────────────────

  describe("per-API rate limits", () => {
    it("uses correct limit for metrics API (100/hr)", () => {
      expect(rlm.getRemainingCalls("metrics", USER_ID)).toBe(100);
    });

    it("uses correct limit for spans API (300/hr)", () => {
      expect(rlm.getRemainingCalls("spans", USER_ID)).toBe(300);
    });

    it("uses correct limit for monitors API (60/hr)", () => {
      expect(rlm.getRemainingCalls("monitors", USER_ID)).toBe(60);
    });

    it("uses correct limit for logs API (300/hr)", () => {
      expect(rlm.getRemainingCalls("logs", USER_ID)).toBe(300);
    });

    it("uses correct limit for dora API (120/hr)", () => {
      expect(rlm.getRemainingCalls("dora", USER_ID)).toBe(120);
    });

    it("uses correct limit for service_catalog API (60/hr)", () => {
      expect(rlm.getRemainingCalls("service_catalog", USER_ID)).toBe(60);
    });
  });

  // ──────────────────────────────────────────────
  // Allows calls within limit
  // ──────────────────────────────────────────────

  describe("allows calls within limit", () => {
    it("permits calls up to the rate limit", () => {
      const limit = RATE_LIMITS.monitors; // 60

      for (let i = 0; i < limit; i++) {
        expect(rlm.canCall("monitors", USER_ID)).toBe(true);
        rlm.recordCall("monitors", USER_ID);
      }

      // Exactly at limit — should be blocked
      expect(rlm.canCall("monitors", USER_ID)).toBe(false);
    });

    it("decrements remaining calls correctly", () => {
      rlm.recordCall("metrics", USER_ID);
      expect(rlm.getRemainingCalls("metrics", USER_ID)).toBe(RATE_LIMITS.metrics - 1);

      rlm.recordCall("metrics", USER_ID);
      expect(rlm.getRemainingCalls("metrics", USER_ID)).toBe(RATE_LIMITS.metrics - 2);
    });

    it("remaining calls never goes below 0", () => {
      const limit = RATE_LIMITS.monitors;
      for (let i = 0; i < limit + 5; i++) {
        rlm.recordCall("monitors", USER_ID);
      }
      expect(rlm.getRemainingCalls("monitors", USER_ID)).toBe(0);
    });
  });

  // ──────────────────────────────────────────────
  // Blocks calls when limit exceeded
  // ──────────────────────────────────────────────

  describe("blocks calls when limit exceeded", () => {
    it("blocks calls after limit is exhausted", () => {
      const limit = RATE_LIMITS.monitors; // 60

      for (let i = 0; i < limit; i++) {
        rlm.recordCall("monitors", USER_ID);
      }

      expect(rlm.canCall("monitors", USER_ID)).toBe(false);
      expect(rlm.getRemainingCalls("monitors", USER_ID)).toBe(0);
    });

    it("continues blocking after additional recordCall past limit", () => {
      const limit = RATE_LIMITS.monitors;

      for (let i = 0; i < limit + 3; i++) {
        rlm.recordCall("monitors", USER_ID);
      }

      expect(rlm.canCall("monitors", USER_ID)).toBe(false);
    });
  });

  // ──────────────────────────────────────────────
  // Sliding window — resets after 1 hour
  // ──────────────────────────────────────────────

  describe("sliding window tracking", () => {
    it("resets quota after 1-hour window expires", () => {
      const limit = RATE_LIMITS.metrics;

      // Exhaust the limit
      for (let i = 0; i < limit; i++) {
        rlm.recordCall("metrics", USER_ID);
      }
      expect(rlm.canCall("metrics", USER_ID)).toBe(false);

      // Advance past the 1-hour window
      vi.advanceTimersByTime(3_600_001);

      // Should be allowed again
      expect(rlm.canCall("metrics", USER_ID)).toBe(true);
      expect(rlm.getRemainingCalls("metrics", USER_ID)).toBe(RATE_LIMITS.metrics);
    });

    it("still blocks just before window expires", () => {
      const limit = RATE_LIMITS.metrics;

      for (let i = 0; i < limit; i++) {
        rlm.recordCall("metrics", USER_ID);
      }

      vi.advanceTimersByTime(3_599_999);
      expect(rlm.canCall("metrics", USER_ID)).toBe(false);
    });

    it("recordCall creates a new window after expiry", () => {
      rlm.recordCall("metrics", USER_ID);
      const resetTime1 = rlm.getResetTime("metrics", USER_ID);

      // Advance past window
      vi.advanceTimersByTime(3_600_001);

      rlm.recordCall("metrics", USER_ID);
      const resetTime2 = rlm.getResetTime("metrics", USER_ID);

      // New window should have a later reset time
      expect(resetTime2).toBeGreaterThan(resetTime1!);
    });

    it("getResetTime returns correct expiry after recordCall", () => {
      const now = Date.now();
      rlm.recordCall("metrics", USER_ID);

      const resetTime = rlm.getResetTime("metrics", USER_ID);
      expect(resetTime).toBe(now + 3_600_000);
    });
  });

  // ──────────────────────────────────────────────
  // Per-user isolation
  // ──────────────────────────────────────────────

  describe("per-user isolation", () => {
    it("different users have independent quotas", () => {
      const limit = RATE_LIMITS.monitors;

      // Exhaust user A
      for (let i = 0; i < limit; i++) {
        rlm.recordCall("monitors", "user-A");
      }
      expect(rlm.canCall("monitors", "user-A")).toBe(false);

      // User B is unaffected
      expect(rlm.canCall("monitors", "user-B")).toBe(true);
      expect(rlm.getRemainingCalls("monitors", "user-B")).toBe(RATE_LIMITS.monitors);
    });
  });

  // ──────────────────────────────────────────────
  // Per-API isolation
  // ──────────────────────────────────────────────

  describe("per-API isolation", () => {
    it("different APIs have independent quotas for same user", () => {
      const metricsLimit = RATE_LIMITS.metrics;

      // Exhaust metrics
      for (let i = 0; i < metricsLimit; i++) {
        rlm.recordCall("metrics", USER_ID);
      }
      expect(rlm.canCall("metrics", USER_ID)).toBe(false);

      // logs is unaffected
      expect(rlm.canCall("logs", USER_ID)).toBe(true);
      expect(rlm.getRemainingCalls("logs", USER_ID)).toBe(RATE_LIMITS.logs);
    });
  });
});
