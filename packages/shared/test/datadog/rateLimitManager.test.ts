import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { RateLimitManager } from "../../src/datadog/rateLimitManager.js";
import { RATE_LIMITS } from "../../src/constants.js";

const API = "metrics" as const;  // limit: 100
const LOW_API = "monitors" as const; // limit: 60
const USER = "user-1";
const USER_2 = "user-2";

const HOUR_MS = 3_600_000;

describe("RateLimitManager — canCall", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-05-30T12:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns true for an unknown api+user (no quota yet)", () => {
    const mgr = new RateLimitManager();
    expect(mgr.canCall(API, USER)).toBe(true);
  });

  it("returns true after first recordCall (used=1 < limit)", () => {
    const mgr = new RateLimitManager();
    mgr.recordCall(API, USER);
    expect(mgr.canCall(API, USER)).toBe(true);
  });

  it("returns false when used equals limit", () => {
    const mgr = new RateLimitManager();
    const limit = RATE_LIMITS[API]; // 100
    for (let i = 0; i < limit; i++) mgr.recordCall(API, USER);
    expect(mgr.canCall(API, USER)).toBe(false);
  });

  it("returns true again after the 1-hour window expires", () => {
    const mgr = new RateLimitManager();
    const limit = RATE_LIMITS[API];
    for (let i = 0; i < limit; i++) mgr.recordCall(API, USER);
    expect(mgr.canCall(API, USER)).toBe(false);
    // Advance past the reset window
    vi.advanceTimersByTime(HOUR_MS + 1);
    expect(mgr.canCall(API, USER)).toBe(true);
  });

  it("treats different users as independent (user-2 still allowed when user-1 is exhausted)", () => {
    const mgr = new RateLimitManager();
    const limit = RATE_LIMITS[API];
    for (let i = 0; i < limit; i++) mgr.recordCall(API, USER);
    expect(mgr.canCall(API, USER)).toBe(false);
    expect(mgr.canCall(API, USER_2)).toBe(true);
  });

  it("treats different APIs as independent for the same user", () => {
    const mgr = new RateLimitManager();
    const limit = RATE_LIMITS[LOW_API];
    for (let i = 0; i < limit; i++) mgr.recordCall(LOW_API, USER);
    expect(mgr.canCall(LOW_API, USER)).toBe(false);
    expect(mgr.canCall(API, USER)).toBe(true);
  });

  it("exactly at limit boundary: used=limit-1 is still allowed", () => {
    const mgr = new RateLimitManager();
    const limit = RATE_LIMITS[API];
    for (let i = 0; i < limit - 1; i++) mgr.recordCall(API, USER);
    expect(mgr.canCall(API, USER)).toBe(true);
  });
});

describe("RateLimitManager — recordCall", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-05-30T12:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("creates a new quota on first recordCall with used=1", () => {
    const mgr = new RateLimitManager();
    mgr.recordCall(API, USER);
    expect(mgr.getRemainingCalls(API, USER)).toBe(RATE_LIMITS[API] - 1);
  });

  it("increments used on each successive call", () => {
    const mgr = new RateLimitManager();
    mgr.recordCall(API, USER);
    mgr.recordCall(API, USER);
    mgr.recordCall(API, USER);
    expect(mgr.getRemainingCalls(API, USER)).toBe(RATE_LIMITS[API] - 3);
  });

  it("resets quota when window has expired and a new call is made", () => {
    const mgr = new RateLimitManager();
    const limit = RATE_LIMITS[API];
    for (let i = 0; i < limit; i++) mgr.recordCall(API, USER);
    // Window expires
    vi.advanceTimersByTime(HOUR_MS + 1);
    // recordCall on the expired quota should re-initialise used=1
    mgr.recordCall(API, USER);
    expect(mgr.getRemainingCalls(API, USER)).toBe(limit - 1);
  });

  it("sets resetAt approximately 1 hour from now", () => {
    const now = Date.now();
    const mgr = new RateLimitManager();
    mgr.recordCall(API, USER);
    const resetAt = mgr.getResetTime(API, USER);
    expect(resetAt).toBeDefined();
    expect(resetAt! - now).toBeCloseTo(HOUR_MS, -2); // within 100ms
  });
});

describe("RateLimitManager — getResetTime", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-05-30T12:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns undefined before any call is recorded", () => {
    const mgr = new RateLimitManager();
    expect(mgr.getResetTime(API, USER)).toBeUndefined();
  });

  it("returns a future timestamp after the first recordCall", () => {
    const mgr = new RateLimitManager();
    mgr.recordCall(API, USER);
    const resetAt = mgr.getResetTime(API, USER);
    expect(typeof resetAt).toBe("number");
    expect(resetAt!).toBeGreaterThan(Date.now());
  });

  it("returns the same resetAt for subsequent calls within the same window", () => {
    const mgr = new RateLimitManager();
    mgr.recordCall(API, USER);
    const first = mgr.getResetTime(API, USER);
    vi.advanceTimersByTime(60_000); // 1 min later, still within window
    mgr.recordCall(API, USER);
    const second = mgr.getResetTime(API, USER);
    expect(second).toBe(first); // same quota object, resetAt unchanged
  });

  it("returns a new (later) resetAt after the window expires and a call is made", () => {
    const mgr = new RateLimitManager();
    mgr.recordCall(API, USER);
    const firstReset = mgr.getResetTime(API, USER);
    vi.advanceTimersByTime(HOUR_MS + 1);
    mgr.recordCall(API, USER); // triggers re-init
    const secondReset = mgr.getResetTime(API, USER);
    expect(secondReset!).toBeGreaterThan(firstReset!);
  });

  it("is independent per user", () => {
    const mgr = new RateLimitManager();
    mgr.recordCall(API, USER);
    vi.advanceTimersByTime(5_000);
    mgr.recordCall(API, USER_2);
    const r1 = mgr.getResetTime(API, USER)!;
    const r2 = mgr.getResetTime(API, USER_2)!;
    expect(r2).toBeGreaterThan(r1);
  });
});

describe("RateLimitManager — getRemainingCalls", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-05-30T12:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns full limit for an unknown api+user", () => {
    const mgr = new RateLimitManager();
    expect(mgr.getRemainingCalls(API, USER)).toBe(RATE_LIMITS[API]);
  });

  it("decrements by 1 for each recordCall", () => {
    const mgr = new RateLimitManager();
    mgr.recordCall(API, USER);
    expect(mgr.getRemainingCalls(API, USER)).toBe(RATE_LIMITS[API] - 1);
    mgr.recordCall(API, USER);
    expect(mgr.getRemainingCalls(API, USER)).toBe(RATE_LIMITS[API] - 2);
  });

  it("never goes below 0 (Math.max guard)", () => {
    const mgr = new RateLimitManager();
    const limit = RATE_LIMITS[LOW_API];
    // Exhaust the limit
    for (let i = 0; i < limit; i++) mgr.recordCall(LOW_API, USER);
    expect(mgr.getRemainingCalls(LOW_API, USER)).toBe(0);
  });

  it("returns the full limit after the window expires (no new call needed)", () => {
    const mgr = new RateLimitManager();
    const limit = RATE_LIMITS[API];
    for (let i = 0; i < limit; i++) mgr.recordCall(API, USER);
    vi.advanceTimersByTime(HOUR_MS + 1);
    // Expired quota should read as full remaining again
    expect(mgr.getRemainingCalls(API, USER)).toBe(limit);
  });

  it("is independent per user for the same API", () => {
    const mgr = new RateLimitManager();
    mgr.recordCall(API, USER);
    mgr.recordCall(API, USER);
    expect(mgr.getRemainingCalls(API, USER)).toBe(RATE_LIMITS[API] - 2);
    expect(mgr.getRemainingCalls(API, USER_2)).toBe(RATE_LIMITS[API]);
  });
});

describe("RateLimitManager — concurrent update simulation", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-05-30T12:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("handles rapid successive calls without going negative", () => {
    const mgr = new RateLimitManager();
    const limit = RATE_LIMITS[LOW_API];
    // Simulate rapid calls, including one beyond the limit
    for (let i = 0; i < limit + 10; i++) mgr.recordCall(LOW_API, USER);
    expect(mgr.getRemainingCalls(LOW_API, USER)).toBe(0);
    expect(mgr.canCall(LOW_API, USER)).toBe(false);
  });
});
