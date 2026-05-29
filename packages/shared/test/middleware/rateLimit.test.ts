import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  checkRateLimit,
  getRemainingCalls,
  clearRateLimits,
} from "../../src/middleware/rateLimit.js";
import { ToolExecutionError } from "../../src/formatter/errors.js";
import { TIER_QUOTAS, FREE_TOOLS } from "../../src/constants.js";

describe("checkRateLimit", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-05-29T00:00:00Z"));
    clearRateLimits();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    clearRateLimits();
  });

  it("passes for a free user calling a free tool", () => {
    const freeTool = FREE_TOOLS[0] as string;
    expect(() => checkRateLimit("user-1", "free", freeTool)).not.toThrow();
  });

  it("throws tier_restricted for a free user calling a paid tool", () => {
    try {
      checkRateLimit("user-1", "free", "root_cause_analysis");
      expect.fail("should have thrown");
    } catch (e) {
      expect((e as ToolExecutionError).code).toBe("tier_restricted");
    }
  });

  it("passes for a pro user calling any tool", () => {
    expect(() => checkRateLimit("user-2", "pro", "root_cause_analysis")).not.toThrow();
  });

  it("tracks and exhausts the daily quota", () => {
    const quota = TIER_QUOTAS.free;
    for (let i = 0; i < quota; i++) {
      checkRateLimit("user-3", "free", FREE_TOOLS[0] as string);
    }
    expect(() =>
      checkRateLimit("user-3", "free", FREE_TOOLS[0] as string),
    ).toThrow(ToolExecutionError);

    try {
      checkRateLimit("user-3", "free", FREE_TOOLS[0] as string);
    } catch (e) {
      expect((e as ToolExecutionError).code).toBe("rate_limited");
    }
  });

  it("resets the window after 24 hours", () => {
    const quota = TIER_QUOTAS.free;
    for (let i = 0; i < quota; i++) {
      checkRateLimit("user-4", "free", FREE_TOOLS[0] as string);
    }
    // Advance 24h + 1s
    vi.setSystemTime(new Date(Date.now() + 24 * 60 * 60 * 1000 + 1000));
    // Should not throw after window reset
    expect(() =>
      checkRateLimit("user-4", "free", FREE_TOOLS[0] as string),
    ).not.toThrow();
  });

  it("does not enforce a quota for enterprise tier (unlimited)", () => {
    // Enterprise has Infinity quota — should never throw on rate
    for (let i = 0; i < 1000; i++) {
      expect(() =>
        checkRateLimit("ent-user", "enterprise", "any_tool"),
      ).not.toThrow();
    }
  });
});

describe("getRemainingCalls", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-05-29T00:00:00Z"));
    clearRateLimits();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    clearRateLimits();
  });

  it("returns full quota when no calls have been made", () => {
    expect(getRemainingCalls("fresh-user", "free")).toBe(TIER_QUOTAS.free);
  });

  it("decrements with each call", () => {
    checkRateLimit("dec-user", "free", FREE_TOOLS[0] as string);
    expect(getRemainingCalls("dec-user", "free")).toBe(TIER_QUOTAS.free - 1);
  });

  it("returns Infinity for enterprise tier", () => {
    expect(getRemainingCalls("ent-user", "enterprise")).toBe(Infinity);
  });
});
