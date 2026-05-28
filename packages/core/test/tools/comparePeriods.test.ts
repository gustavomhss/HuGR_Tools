import { describe, it, expect, vi } from "vitest";
import { comparePeriodsHandler } from "../../src/tools/comparePeriods.js";
import { createMockContext } from "./testHelpers.js";

describe("comparePeriodsHandler", () => {
  it("compares this_hour_vs_last_hour with metrics", async () => {
    const ctx = createMockContext();

    const result = await comparePeriodsHandler(
      { service: "checkout", preset: "this_hour_vs_last_hour", environment: "production" },
      ctx,
    );

    expect(result.content).toContain("compare_periods");
    expect(result.content).toContain("metric");
    expect(result.hints).toBeInstanceOf(Array);
  });

  it("compares today_vs_yesterday", async () => {
    const ctx = createMockContext();

    const result = await comparePeriodsHandler(
      { service: "checkout", preset: "today_vs_yesterday" },
      ctx,
    );

    expect(result.content).toContain("compare_periods");
    expect(result.hints).toBeInstanceOf(Array);
  });

  it("compares this_hour_vs_same_hour_yesterday", async () => {
    const ctx = createMockContext();

    const result = await comparePeriodsHandler(
      { service: "checkout", preset: "this_hour_vs_same_hour_yesterday" },
      ctx,
    );

    expect(result.content).toContain("compare_periods");
  });

  it("throws noDataError when metrics API returns empty series", async () => {
    const ctx = createMockContext();
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockResolvedValue({ series: [] });

    await expect(
      comparePeriodsHandler({ service: "checkout", preset: "this_hour_vs_last_hour" }, ctx),
    ).rejects.toThrow("No data");
  });

  // --- Preset coverage ---

  it("compares this_week_vs_last_week", async () => {
    const ctx = createMockContext();

    const result = await comparePeriodsHandler(
      { service: "api-gateway", preset: "this_week_vs_last_week", environment: "staging" },
      ctx,
    );

    expect(result.content).toContain("compare_periods");
    expect(result.content).toContain("this_week_vs_last_week");
    expect(result.content).toContain("api-gateway");
    expect(result.content).toContain("staging");
    expect(result.hints).toBeInstanceOf(Array);
  });

  it("compares custom preset with valid custom_a, custom_b, and duration", async () => {
    const ctx = createMockContext();

    const result = await comparePeriodsHandler(
      {
        service: "checkout",
        preset: "custom",
        custom_a: "2025-01-10T00:00:00Z",
        custom_b: "2025-01-03T00:00:00Z",
        duration: "24h",
      },
      ctx,
    );

    expect(result.content).toContain("compare_periods");
    expect(result.content).toContain("custom");
    expect(result.content).toContain("2025-01-10T00:00:00Z");
    expect(result.content).toContain("2025-01-03T00:00:00Z");
    expect(result.hints).toBeInstanceOf(Array);
  });

  it("custom preset supports all valid durations (1h, 6h, 24h, 7d)", async () => {
    for (const dur of ["1h", "6h", "24h", "7d"]) {
      const ctx = createMockContext();

      const result = await comparePeriodsHandler(
        {
          service: "checkout",
          preset: "custom",
          custom_a: "2025-03-01T00:00:00Z",
          custom_b: "2025-02-01T00:00:00Z",
          duration: dur,
        },
        ctx,
      );

      expect(result.content).toContain("compare_periods");
      expect(result.content).toContain(`+ ${dur}`);
    }
  });

  // --- Custom preset validation errors ---

  it("throws validationError when custom preset missing required params", async () => {
    const ctx = createMockContext();

    await expect(
      comparePeriodsHandler({ service: "checkout", preset: "custom" }, ctx),
    ).rejects.toThrow("custom_a/custom_b/duration");
  });

  it("throws validationError for invalid duration in custom preset", async () => {
    const ctx = createMockContext();

    await expect(
      comparePeriodsHandler({
        service: "checkout",
        preset: "custom",
        custom_a: "2025-01-10T00:00:00Z",
        custom_b: "2025-01-03T00:00:00Z",
        duration: "3h",
      }, ctx),
    ).rejects.toThrow("Invalid duration");
  });

  it("throws validationError for invalid custom_a date", async () => {
    const ctx = createMockContext();

    await expect(
      comparePeriodsHandler({
        service: "checkout",
        preset: "custom",
        custom_a: "not-a-date",
        custom_b: "2025-01-03T00:00:00Z",
        duration: "24h",
      }, ctx),
    ).rejects.toThrow("Invalid ISO 8601 date");
  });

  it("throws validationError for invalid custom_b date", async () => {
    const ctx = createMockContext();

    await expect(
      comparePeriodsHandler({
        service: "checkout",
        preset: "custom",
        custom_a: "2025-01-10T00:00:00Z",
        custom_b: "not-a-date",
        duration: "24h",
      }, ctx),
    ).rejects.toThrow("Invalid ISO 8601 date");
  });

  it("throws validationError for unknown preset", async () => {
    const ctx = createMockContext();

    await expect(
      comparePeriodsHandler({ service: "checkout", preset: "invalid_preset" }, ctx),
    ).rejects.toThrow("Unknown preset");
  });

  // --- Metric data with significant deltas and hints ---

  it("detects REGRESSION when latency increases > 10%", async () => {
    const ctx = createMockContext();
    const callIndex = { i: 0 };

    // 4 metrics x 2 periods = 8 calls
    // p99: period_a=200, period_b=100 → +100% REGRESSION (higher is worse)
    // p50: period_a=50, period_b=50 → 0% STABLE
    // error_rate: period_a=5, period_b=5 → 0% STABLE
    // throughput: period_a=1000, period_b=1000 → 0% STABLE
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockImplementation(() => {
      const i = callIndex.i++;
      const values: number[] = [200, 100, 50, 50, 5, 5, 1000, 1000];
      return Promise.resolve({
        series: [{ pointlist: [[Date.now(), values[i]]] }],
      });
    });

    const result = await comparePeriodsHandler(
      { service: "checkout", preset: "this_hour_vs_last_hour" },
      ctx,
    );

    expect(result.content).toContain("REGRESSION");
    expect(result.content).toContain("p99_latency_ms");
    expect(result.hints).toContain("1 metric(s) regressed > 10%: p99_latency_ms");
  });

  it("detects IMPROVEMENT when latency decreases > 10%", async () => {
    const ctx = createMockContext();
    const callIndex = { i: 0 };

    // p99: period_a=50, period_b=100 → -50% IMPROVEMENT (lower latency is better)
    // p50: period_a=20, period_b=40 → -50% IMPROVEMENT
    // error_rate: period_a=1, period_b=10 → -90% IMPROVEMENT
    // throughput: period_a=2000, period_b=1000 → +100% IMPROVEMENT (higher throughput is better)
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockImplementation(() => {
      const i = callIndex.i++;
      const values: number[] = [50, 100, 20, 40, 1, 10, 2000, 1000];
      return Promise.resolve({
        series: [{ pointlist: [[Date.now(), values[i]]] }],
      });
    });

    const result = await comparePeriodsHandler(
      { service: "checkout", preset: "this_hour_vs_last_hour" },
      ctx,
    );

    expect(result.content).toContain("IMPROVEMENT");
    expect(result.hints.some((h: string) => h.includes("metric(s) improved > 10%"))).toBe(true);
    // All 4 metrics improved
    expect(result.hints.some((h: string) => h.includes("4 metric(s) improved"))).toBe(true);
  });

  it("reports STABLE when all deltas are within 10%", async () => {
    const ctx = createMockContext();
    const callIndex = { i: 0 };

    // All metrics: period_a ≈ period_b (within 10%)
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockImplementation(() => {
      const i = callIndex.i++;
      // Slight variations but within 10%
      const values: number[] = [105, 100, 48, 50, 4.8, 5, 990, 1000];
      return Promise.resolve({
        series: [{ pointlist: [[Date.now(), values[i]]] }],
      });
    });

    const result = await comparePeriodsHandler(
      { service: "checkout", preset: "this_hour_vs_last_hour" },
      ctx,
    );

    expect(result.content).toContain("STABLE");
    expect(result.content).not.toContain("REGRESSION");
    expect(result.content).not.toContain("IMPROVEMENT");
    expect(result.hints).toContain("All metrics stable (within 10% of baseline)");
  });

  it("detects throughput REGRESSION when throughput drops > 10%", async () => {
    const ctx = createMockContext();
    const callIndex = { i: 0 };

    // p99, p50, error: stable; throughput drops 50%
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockImplementation(() => {
      const i = callIndex.i++;
      const values: number[] = [100, 100, 50, 50, 5, 5, 500, 1000];
      return Promise.resolve({
        series: [{ pointlist: [[Date.now(), values[i]]] }],
      });
    });

    const result = await comparePeriodsHandler(
      { service: "checkout", preset: "this_hour_vs_last_hour" },
      ctx,
    );

    expect(result.content).toContain("REGRESSION");
    expect(result.hints.some((h: string) => h.includes("throughput_rpm"))).toBe(true);
  });

  // --- Partial data / degraded API ---

  it("handles partial API failures and reports degraded metrics", async () => {
    const ctx = createMockContext();
    const callIndex = { i: 0 };

    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockImplementation(() => {
      const i = callIndex.i++;
      // Fail the 2nd call (p99 period B) and 5th call (error_rate period A)
      if (i === 1 || i === 4) {
        return Promise.reject(new Error("API timeout"));
      }
      return Promise.resolve({
        series: [{ pointlist: [[Date.now(), 100]] }],
      });
    });

    const result = await comparePeriodsHandler(
      { service: "checkout", preset: "this_hour_vs_last_hour" },
      ctx,
    );

    expect(result.content).toContain("N/A");
    expect(result.hints.some((h: string) => h.includes("Partial data"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("p99_latency_ms period B"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("error_rate_pct period A"))).toBe(true);
  });

  // --- N/A delta formatting ---

  it("shows N/A delta when one period has no data", async () => {
    const ctx = createMockContext();
    const callIndex = { i: 0 };

    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockImplementation(() => {
      const i = callIndex.i++;
      // Return empty series for all period B calls (odd indices)
      if (i % 2 === 1) {
        return Promise.resolve({ series: [{ pointlist: [] }] });
      }
      return Promise.resolve({
        series: [{ pointlist: [[Date.now(), 100]] }],
      });
    });

    const result = await comparePeriodsHandler(
      { service: "checkout", preset: "this_hour_vs_last_hour" },
      ctx,
    );

    expect(result.content).toContain("N/A");
  });

  // --- Default environment ---

  it("defaults to production environment when not specified", async () => {
    const ctx = createMockContext();

    const result = await comparePeriodsHandler(
      { service: "checkout", preset: "this_hour_vs_last_hour" },
      ctx,
    );

    expect(result.content).toContain("production");
  });

  // --- Delta formatting with positive/negative signs ---

  it("formats positive deltas with + sign and negative with - sign", async () => {
    const ctx = createMockContext();
    const callIndex = { i: 0 };

    // p99: A=150, B=100 → +50%; throughput: A=50, B=100 → -50%
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockImplementation(() => {
      const i = callIndex.i++;
      const values: number[] = [150, 100, 50, 50, 5, 5, 50, 100];
      return Promise.resolve({
        series: [{ pointlist: [[Date.now(), values[i]]] }],
      });
    });

    const result = await comparePeriodsHandler(
      { service: "checkout", preset: "this_hour_vs_last_hour" },
      ctx,
    );

    expect(result.content).toContain("+50.0%");
    expect(result.content).toContain("-50.0%");
  });

  // --- Multi-point average extraction ---

  it("averages multiple data points within a series", async () => {
    const ctx = createMockContext();
    const now = Date.now();

    // All calls return 3 points averaging to 100
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockResolvedValue({
      series: [{ pointlist: [[now, 80], [now + 1000, 100], [now + 2000, 120]] }],
    });

    const result = await comparePeriodsHandler(
      { service: "checkout", preset: "this_hour_vs_last_hour" },
      ctx,
    );

    // Both periods average to 100, so delta should be 0% and status STABLE
    expect(result.content).toContain("STABLE");
    expect(result.content).toContain("0.0%");
  });
});
