import { describe, it, expect, vi } from "vitest";
import { traceOutliersHandler } from "../../src/tools/traceOutliers.js";
import { createMockContext } from "./testHelpers.js";

describe("trace_outliers", () => {
  it("returns CSV with outlier traces", async () => {
    const ctx = createMockContext();
    // Step 1: aggregate for avg/p99/p50/count
    (ctx.provider.aggregateSpans as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        buckets: [
          { computes: { c0: 100_000_000, c1: 500_000_000, c2: 80_000_000, c3: 1000 } },
        ],
      },
    });
    // Step 2: search for outliers
    (ctx.provider.searchSpansAdvanced as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { trace_id: "outlier-1", resource_name: "GET /slow", duration: 800_000_000, timestamp: "2024-01-01T00:00:00Z" } },
        { attributes: { trace_id: "outlier-2", resource_name: "GET /very-slow", duration: 1_200_000_000, timestamp: "2024-01-01T00:01:00Z" } },
      ],
    });

    const result = await traceOutliersHandler(
      { service: "web", timeframe: "1h", environment: "production", threshold_sigma: 3 },
      ctx,
    );

    expect(result.content).toContain("trace_id,resource,duration_ms,sigma_deviation,timestamp");
    expect(result.content).toContain("outlier-1");
    expect(result.content).toContain("outlier-2");
    expect(result.hints.some((h) => h.includes("outlier"))).toBe(true);
    expect(result.hints.some((h) => h.includes("threshold"))).toBe(true);
  });

  it("throws noDataError when aggregate returns no data", async () => {
    const ctx = createMockContext();
    (ctx.provider.aggregateSpans as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { buckets: [] },
    });

    await expect(
      traceOutliersHandler({ service: "web", timeframe: "1h", environment: "production", threshold_sigma: 3 }, ctx),
    ).rejects.toThrow("No data found");
  });

  it("throws when no outlier spans found above threshold", async () => {
    const ctx = createMockContext();
    (ctx.provider.aggregateSpans as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        buckets: [{ computes: { c0: 100_000_000, c1: 200_000_000, c2: 80_000_000, c3: 100 } }],
      },
    });
    (ctx.provider.searchSpansAdvanced as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    await expect(
      traceOutliersHandler({ service: "web", timeframe: "1h", environment: "production", threshold_sigma: 3 }, ctx),
    ).rejects.toThrow("No data found");
  });
});
