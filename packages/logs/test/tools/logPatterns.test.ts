import { describe, it, expect, vi } from "vitest";
import { logPatternsHandler } from "../../src/tools/logPatterns.js";
import { createMockContext } from "./testHelpers.js";

describe("log_patterns", () => {
  it("returns CSV with log patterns", async () => {
    const ctx = createMockContext();
    (ctx.provider.aggregateLogs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        buckets: [
          { by: { "@message_pattern": "GET /api/* 200" }, computes: { c0: 500 } },
          { by: { "@message_pattern": "POST /auth/* 401" }, computes: { c0: 100 } },
        ],
      },
    });

    const result = await logPatternsHandler(
      { service: "web", environment: "production", timeframe: "1h", detail: "concise" },
      ctx,
    );

    expect(result.content).toContain("pattern,count,pct_of_total");
    expect(result.content).toContain("GET /api");
    expect(result.hints).toContain("Found 2 distinct patterns");
  });

  it("throws noDataError when no patterns", async () => {
    const ctx = createMockContext();
    (ctx.provider.aggregateLogs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { buckets: [] },
    });

    await expect(
      logPatternsHandler(
        { service: "web", environment: "production", timeframe: "1h", detail: "concise" },
        ctx,
      ),
    ).rejects.toThrow("No data found");
  });

  it("computes correct pct_of_total", async () => {
    const ctx = createMockContext();
    (ctx.provider.aggregateLogs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        buckets: [
          { by: { "@message_pattern": "pattern_a" }, computes: { c0: 750 } },
          { by: { "@message_pattern": "pattern_b" }, computes: { c0: 250 } },
        ],
      },
    });

    const result = await logPatternsHandler(
      { service: "web", environment: "production", timeframe: "1h", detail: "concise" },
      ctx,
    );

    expect(result.content).toContain("75.0");
    expect(result.content).toContain("25.0");
  });

  it("truncates rows at maxResults boundary in concise mode", async () => {
    const ctx = createMockContext();
    const buckets = Array.from({ length: 15 }, (_, i) => ({
      by: { "@message_pattern": `pattern_${i}` },
      computes: { c0: 1000 - i * 50 },
    }));
    (ctx.provider.aggregateLogs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { buckets },
    });

    const result = await logPatternsHandler(
      { service: "api", environment: "production", timeframe: "1h", detail: "concise" },
      ctx,
    );

    // Should show max 10 rows in concise mode
    expect(result.content).toContain("pattern_0");
    expect(result.content).toContain("pattern_9");
    expect(result.content).not.toContain("pattern_10");
  });

  it("includes environment in query", async () => {
    const ctx = createMockContext();
    (ctx.provider.aggregateLogs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        buckets: [
          { by: { "@message_pattern": "GET /api/*" }, computes: { c0: 100 } },
        ],
      },
    });

    await logPatternsHandler(
      { service: "api", environment: "staging", timeframe: "1h", detail: "concise" },
      ctx,
    );

    const call = (ctx.provider.aggregateLogs as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(call.filter.query).toContain("env:staging");
    expect(call.filter.query).toContain("service:api");
  });
});
