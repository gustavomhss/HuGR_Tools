import { describe, it, expect, vi } from "vitest";
import { latencyBreakdownHandler } from "../../src/tools/latencyBreakdown.js";
import { createMockContext } from "./testHelpers.js";

describe("latency_breakdown", () => {
  it("returns YAML with span type breakdown", async () => {
    const ctx = createMockContext();
    (ctx.provider.aggregateSpans as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        buckets: [
          { by: { "@span.type": "web" }, computes: { c0: 500_000_000, c1: 100 } },
          { by: { "@span.type": "sql" }, computes: { c0: 300_000_000, c1: 50 } },
          { by: { "@span.type": "http" }, computes: { c0: 200_000_000, c1: 30 } },
        ],
      },
    });

    const result = await latencyBreakdownHandler(
      { service: "web-api", timeframe: "1h", environment: "production" },
      ctx,
    );

    expect(result.content).toContain("web");
    expect(result.content).toContain("sql");
    expect(result.content).toContain("http");
    expect(result.content).toContain("pct_of_trace");
    expect(result.hints.some((h) => h.includes("% of latency"))).toBe(true);
  });

  it("throws noDataError when no buckets", async () => {
    const ctx = createMockContext();
    (ctx.provider.aggregateSpans as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { buckets: [] },
    });

    await expect(
      latencyBreakdownHandler({ service: "web", timeframe: "1h", environment: "production" }, ctx),
    ).rejects.toThrow("No data found");
  });

  it("sorts by total_ms descending", async () => {
    const ctx = createMockContext();
    (ctx.provider.aggregateSpans as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        buckets: [
          { by: { "@span.type": "small" }, computes: { c0: 100_000_000, c1: 10 } },
          { by: { "@span.type": "big" }, computes: { c0: 900_000_000, c1: 20 } },
        ],
      },
    });

    const result = await latencyBreakdownHandler(
      { service: "web", timeframe: "1h", environment: "production" },
      ctx,
    );

    const bigIdx = result.content.indexOf("big");
    const smallIdx = result.content.indexOf("small");
    expect(bigIdx).toBeLessThan(smallIdx);
  });
});
