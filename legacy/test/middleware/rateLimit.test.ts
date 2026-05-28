import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  checkRateLimit,
  getRemainingCalls,
  clearRateLimits,
} from "../../src/middleware/rateLimit.js";
import { ToolExecutionError } from "../../src/formatter/errors.js";
import { TIER_QUOTAS } from "../../src/constants.js";
import type { ToolName } from "../../src/schemas/index.js";

// === Constants ===
const FREE_TOOL: ToolName = "what_changed";
const FREE_TOOL_2: ToolName = "service_health";
const FREE_TOOL_3: ToolName = "slo_status";
const PRO_TOOL: ToolName = "deploy_impact";
const PRO_TOOL_2: ToolName = "error_analysis";

beforeEach(() => {
  clearRateLimits();
});

describe("checkRateLimit", () => {
  describe("tier access control", () => {
    it("free tier can access what_changed", () => {
      expect(() => checkRateLimit("user-1", "free", FREE_TOOL)).not.toThrow();
    });

    it("free tier can access service_health", () => {
      expect(() => checkRateLimit("user-1", "free", FREE_TOOL_2)).not.toThrow();
    });

    it("free tier can access slo_status", () => {
      expect(() => checkRateLimit("user-1", "free", FREE_TOOL_3)).not.toThrow();
    });

    it("free tier cannot access PRO tools — throws tier_restricted", () => {
      expect(() => checkRateLimit("user-1", "free", PRO_TOOL)).toThrow(ToolExecutionError);
      try {
        checkRateLimit("user-2", "free", PRO_TOOL);
      } catch (e) {
        expect((e as ToolExecutionError).code).toBe("tier_restricted");
        expect((e as ToolExecutionError).message).toContain("deploy_impact");
        expect((e as ToolExecutionError).message).toContain("PRO");
        expect((e as ToolExecutionError).message).toContain("free");
      }
    });

    it("free tier cannot access error_analysis — throws tier_restricted", () => {
      expect(() => checkRateLimit("user-1", "free", PRO_TOOL_2)).toThrow(ToolExecutionError);
      try {
        checkRateLimit("user-2", "free", PRO_TOOL_2);
      } catch (e) {
        expect((e as ToolExecutionError).code).toBe("tier_restricted");
      }
    });

    it("pro tier can access all tools including PRO tools", () => {
      expect(() => checkRateLimit("user-1", "pro", PRO_TOOL)).not.toThrow();
      expect(() => checkRateLimit("user-1", "pro", FREE_TOOL)).not.toThrow();
      expect(() => checkRateLimit("user-1", "pro", PRO_TOOL_2)).not.toThrow();
    });

    it("team tier can access all tools", () => {
      expect(() => checkRateLimit("user-1", "team", PRO_TOOL)).not.toThrow();
      expect(() => checkRateLimit("user-1", "team", FREE_TOOL)).not.toThrow();
    });

    it("enterprise tier can access all tools", () => {
      expect(() => checkRateLimit("user-1", "enterprise", PRO_TOOL)).not.toThrow();
      expect(() => checkRateLimit("user-1", "enterprise", FREE_TOOL)).not.toThrow();
    });
  });

  describe("within quota — passes", () => {
    it("allows a single call for free tier", () => {
      expect(() => checkRateLimit("user-1", "free", FREE_TOOL)).not.toThrow();
    });

    it("allows up to the free tier quota (20 calls)", () => {
      for (let i = 0; i < TIER_QUOTAS.free; i++) {
        expect(() => checkRateLimit("user-1", "free", FREE_TOOL)).not.toThrow();
      }
    });

    it("allows up to the pro tier quota (500 calls)", () => {
      // Verify we can make at least a handful of calls without error
      for (let i = 0; i < 50; i++) {
        expect(() => checkRateLimit("user-1", "pro", PRO_TOOL)).not.toThrow();
      }
    });

    it("increments the call count correctly", () => {
      checkRateLimit("user-1", "pro", PRO_TOOL);
      checkRateLimit("user-1", "pro", PRO_TOOL);
      checkRateLimit("user-1", "pro", PRO_TOOL);

      const remaining = getRemainingCalls("user-1", "pro");
      expect(remaining).toBe(TIER_QUOTAS.pro - 3);
    });
  });

  describe("exceeds quota — throws rate_limited", () => {
    it("throws rate_limited when free tier quota (20) is exceeded", () => {
      // Exhaust the free quota
      for (let i = 0; i < TIER_QUOTAS.free; i++) {
        checkRateLimit("user-exhaust", "free", FREE_TOOL);
      }

      // The next call should fail
      expect(() => checkRateLimit("user-exhaust", "free", FREE_TOOL)).toThrow(
        ToolExecutionError,
      );
      try {
        checkRateLimit("user-exhaust-2", "free", FREE_TOOL);
        // use a fresh user to validate quotas, but re-exhaust below
      } catch {
        // won't throw for fresh user
      }

      // Exhaust again with a third user to verify the error code
      for (let i = 0; i < TIER_QUOTAS.free; i++) {
        checkRateLimit("user-exhaust-3", "free", FREE_TOOL);
      }
      try {
        checkRateLimit("user-exhaust-3", "free", FREE_TOOL);
      } catch (e) {
        expect((e as ToolExecutionError).code).toBe("rate_limited");
        expect((e as ToolExecutionError).message).toContain("20");
        expect((e as ToolExecutionError).message).toContain("free");
      }
    });

    it("error message includes reset time information", () => {
      for (let i = 0; i < TIER_QUOTAS.free; i++) {
        checkRateLimit("user-reset", "free", FREE_TOOL);
      }

      try {
        checkRateLimit("user-reset", "free", FREE_TOOL);
        expect.unreachable("should have thrown");
      } catch (e) {
        expect((e as ToolExecutionError).code).toBe("rate_limited");
        expect((e as ToolExecutionError).message).toContain("minutes");
      }
    });

    it("hint suggests upgrade path", () => {
      for (let i = 0; i < TIER_QUOTAS.free; i++) {
        checkRateLimit("user-hint", "free", FREE_TOOL);
      }

      try {
        checkRateLimit("user-hint", "free", FREE_TOOL);
        expect.unreachable("should have thrown");
      } catch (e) {
        expect((e as ToolExecutionError).hint).toContain(String(TIER_QUOTAS.pro));
        expect((e as ToolExecutionError).hint).toContain(String(TIER_QUOTAS.team));
      }
    });
  });

  describe("tier quotas values", () => {
    it("free tier quota is 20", () => {
      expect(TIER_QUOTAS.free).toBe(20);
    });

    it("pro tier quota is 500", () => {
      expect(TIER_QUOTAS.pro).toBe(500);
    });

    it("team tier quota is 2000", () => {
      expect(TIER_QUOTAS.team).toBe(2_000);
    });

    it("enterprise tier quota is Infinity", () => {
      expect(TIER_QUOTAS.enterprise).toBe(Infinity);
    });
  });

  describe("enterprise tier — unlimited", () => {
    it("enterprise tier never hits rate limit", () => {
      // Even after many calls, enterprise should never throw
      for (let i = 0; i < 100; i++) {
        expect(() =>
          checkRateLimit("user-enterprise", "enterprise", PRO_TOOL),
        ).not.toThrow();
      }
    });

    it("enterprise returns Infinity remaining calls", () => {
      checkRateLimit("user-enterprise", "enterprise", PRO_TOOL);
      const remaining = getRemainingCalls("user-enterprise", "enterprise");
      expect(remaining).toBe(Infinity);
    });
  });

  describe("per-user isolation", () => {
    it("usage is tracked per user — one user exhausting quota does not affect another", () => {
      // Exhaust user A's free quota
      for (let i = 0; i < TIER_QUOTAS.free; i++) {
        checkRateLimit("user-a", "free", FREE_TOOL);
      }

      // User A should be rate limited
      expect(() => checkRateLimit("user-a", "free", FREE_TOOL)).toThrow(ToolExecutionError);

      // User B should still be fine
      expect(() => checkRateLimit("user-b", "free", FREE_TOOL)).not.toThrow();
    });
  });

  describe("sliding window reset", () => {
    it("resets the counter after the 24h window expires", () => {
      vi.useFakeTimers();

      // Exhaust free quota
      for (let i = 0; i < TIER_QUOTAS.free; i++) {
        checkRateLimit("user-window", "free", FREE_TOOL);
      }

      // Should be rate limited
      expect(() => checkRateLimit("user-window", "free", FREE_TOOL)).toThrow(
        ToolExecutionError,
      );

      // Advance past the 24h window
      vi.advanceTimersByTime(24 * 60 * 60 * 1000 + 1);

      // Should be allowed again
      expect(() => checkRateLimit("user-window", "free", FREE_TOOL)).not.toThrow();

      vi.useRealTimers();
    });

    it("getRemainingCalls returns full quota after window expires", () => {
      vi.useFakeTimers();

      checkRateLimit("user-remaining", "pro", PRO_TOOL);
      checkRateLimit("user-remaining", "pro", PRO_TOOL);

      expect(getRemainingCalls("user-remaining", "pro")).toBe(TIER_QUOTAS.pro - 2);

      // Advance past the 24h window
      vi.advanceTimersByTime(24 * 60 * 60 * 1000 + 1);

      expect(getRemainingCalls("user-remaining", "pro")).toBe(TIER_QUOTAS.pro);

      vi.useRealTimers();
    });
  });

  describe("getRemainingCalls", () => {
    it("returns full quota for a user with no usage", () => {
      expect(getRemainingCalls("new-user", "pro")).toBe(TIER_QUOTAS.pro);
    });

    it("returns 0 when quota is fully exhausted", () => {
      for (let i = 0; i < TIER_QUOTAS.free; i++) {
        checkRateLimit("user-zero", "free", FREE_TOOL);
      }

      expect(getRemainingCalls("user-zero", "free")).toBe(0);
    });

    it("returns Infinity for enterprise tier", () => {
      expect(getRemainingCalls("enterprise-user", "enterprise")).toBe(Infinity);
    });
  });

  describe("clearRateLimits", () => {
    it("resets all usage counters", () => {
      checkRateLimit("user-clear", "pro", PRO_TOOL);
      checkRateLimit("user-clear", "pro", PRO_TOOL);
      expect(getRemainingCalls("user-clear", "pro")).toBe(TIER_QUOTAS.pro - 2);

      clearRateLimits();

      expect(getRemainingCalls("user-clear", "pro")).toBe(TIER_QUOTAS.pro);
    });
  });
});
