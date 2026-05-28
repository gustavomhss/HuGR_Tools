import { describe, it, expect, vi } from "vitest";
import { p99DeepDiveHandler } from "../../src/tools/p99DeepDive.js";
import { createMockContext } from "./testHelpers.js";

describe("p99_deep_dive", () => {
  it("returns CSV with p99/p50 breakdown", async () => {
    const ctx = createMockContext();
    (ctx.provider.aggregateSpans as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        buckets: [
          { by: { resource_name: "GET /users" }, computes: { c0: 500_000_000, c1: 50_000_000 } },
          { by: { resource_name: "POST /orders" }, computes: { c0: 300_000_000, c1: 100_000_000 } },
        ],
      },
    });

    const result = await p99DeepDiveHandler(
      { service: "web", timeframe: "1h", environment: "production" },
      ctx,
    );

    expect(result.content).toContain("resource,p99_ms,p50_ms,p99_p50_ratio,contribution_pct");
    expect(result.content).toContain("GET /users");
    expect(result.content).toContain("POST /orders");
    expect(result.hints.some((h) => h.includes("Top p99 contributor"))).toBe(true);
  });

  it("throws noDataError when no buckets", async () => {
    const ctx = createMockContext();
    (ctx.provider.aggregateSpans as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { buckets: [] },
    });

    await expect(
      p99DeepDiveHandler({ service: "web", timeframe: "1h", environment: "production" }, ctx),
    ).rejects.toThrow("No data found");
  });

  it("flags high p99/p50 ratios in hints", async () => {
    const ctx = createMockContext();
    (ctx.provider.aggregateSpans as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        buckets: [
          // p99 = 1000ms, p50 = 10ms → ratio = 100x (way over 5x)
          { by: { resource_name: "GET /spike" }, computes: { c0: 1_000_000_000, c1: 10_000_000 } },
        ],
      },
    });

    const result = await p99DeepDiveHandler(
      { service: "web", timeframe: "1h", environment: "production" },
      ctx,
    );

    expect(result.hints.some((h) => h.includes("p99/p50 ratio > 5x"))).toBe(true);
  });
});
