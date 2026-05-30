import { describe, it, expect, vi } from "vitest";
import { logAnalyticsHandler } from "../../src/tools/logAnalytics.js";
import { createMockContext } from "./testHelpers.js";

describe("log_analytics", () => {
  it("returns CSV with custom aggregation", async () => {
    const ctx = createMockContext();
    (ctx.provider.aggregateLogs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        buckets: [
          { by: { service: "checkout" }, computes: { c0: 5000 } },
          { by: { service: "payments" }, computes: { c0: 3000 } },
        ],
      },
    });

    const result = await logAnalyticsHandler(
      {
        query: "*",
        group_by: "service",
        compute: "count",
        environment: "production",
        timeframe: "1h",
        detail: "concise",
      },
      ctx,
    );

    expect(result.content).toContain("service,count_value");
    expect(result.content).toContain("checkout");
    expect(result.content).toContain("5000");
    expect(result.hints).toContain("Found 2 groups");
  });

  it("throws noDataError when no groups", async () => {
    const ctx = createMockContext();
    (ctx.provider.aggregateLogs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { buckets: [] },
    });

    await expect(
      logAnalyticsHandler(
        {
          query: "*",
          group_by: "service",
          compute: "count",
          environment: "production",
          timeframe: "1h",
          detail: "concise",
        },
        ctx,
      ),
    ).rejects.toThrow("No data found");
  });

  it("includes metric in compute when provided", async () => {
    const ctx = createMockContext();
    (ctx.provider.aggregateLogs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        buckets: [
          { by: { host: "host-1" }, computes: { c0: 42.5 } },
        ],
      },
    });

    await logAnalyticsHandler(
      {
        query: "*",
        group_by: "host",
        compute: "avg",
        metric: "@duration",
        environment: "production",
        timeframe: "1h",
        detail: "concise",
      },
      ctx,
    );

    const callArgs = (ctx.provider.aggregateLogs as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(callArgs.compute).toEqual([{ aggregation: "avg", metric: "@duration" }]);
  });

  it("truncates to 10 rows in concise mode and sorts by compute descending", async () => {
    const ctx = createMockContext();
    // 15 buckets — concise maxResults=10, so 5 should be truncated
    const buckets = Array.from({ length: 15 }, (_, i) => ({
      by: { host: `host-${i}` },
      computes: { c0: (i + 1) * 10 }, // host-0=10, host-1=20, ..., host-14=150
    }));
    (ctx.provider.aggregateLogs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { buckets },
    });

    const result = await logAnalyticsHandler(
      {
        query: "*",
        group_by: "host",
        compute: "count",
        environment: "production",
        timeframe: "1h",
        detail: "concise",
      },
      ctx,
    );

    // Should truncate: "Showing 10 of 15 groups"
    expect(result.hints).toContain("Showing 10 of 15 groups");

    // Should NOT contain hosts that fall outside top 10 after descending sort
    // host-14 has 150 (highest), host-0 has 10 (lowest)
    // After sort desc: host-14(150), host-13(140), ..., host-5(60) — top 10
    // host-4(50), host-3(40), host-2(30), host-1(20), host-0(10) — truncated
    expect(result.content).not.toContain("host-0,");
    expect(result.content).not.toContain("host-4,");

    // Verify sort order: first data row after CSV header should be the highest value
    const lines = result.content.split("\n").filter((l: string) => l.trim() !== "");
    // Find the CSV header line
    const headerIdx = lines.findIndex((l: string) => l.includes("host,count_value"));
    expect(headerIdx).toBeGreaterThanOrEqual(0);
    // First data row should be host-14 with value 150 (highest compute)
    expect(lines[headerIdx + 1]).toContain("host-14");
    expect(lines[headerIdx + 1]).toContain("150");
  });

  it("includes environment in query", async () => {
    const ctx = createMockContext();
    (ctx.provider.aggregateLogs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        buckets: [
          { by: { service: "api" }, computes: { c0: 100 } },
        ],
      },
    });

    await logAnalyticsHandler(
      { query: "status:error", group_by: "service", compute: "count", environment: "staging", timeframe: "1h", detail: "concise" },
      ctx,
    );

    const call = (ctx.provider.aggregateLogs as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(call.filter.query).toContain("env:staging");
    // user query is wrapped in quotes so its content is literal, not a bare DSL expression
    expect(call.filter.query).toContain('"status:error"');
  });

  it("escapes DSL injection — OR operator in params.query does not expand scope", async () => {
    const ctx = createMockContext();
    (ctx.provider.aggregateLogs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { buckets: [{ by: { service: "api" }, computes: { c0: 1 } }] },
    });

    await logAnalyticsHandler(
      { query: "error OR debug", group_by: "service", compute: "count", environment: "production", timeframe: "1h", detail: "concise" },
      ctx,
    );

    const call = (ctx.provider.aggregateLogs as ReturnType<typeof vi.fn>).mock.calls[0][0];
    // The injection attempt must be quoted — "error OR debug" — not a bare OR clause
    expect(call.filter.query).toContain('"error OR debug"');
    // Must NOT appear as bare: error OR debug env:production
    expect(call.filter.query).not.toMatch(/^error OR debug /);
  });

  it('escapes DSL injection — embedded double quotes in params.query are escaped', async () => {
    const ctx = createMockContext();
    (ctx.provider.aggregateLogs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { buckets: [{ by: { service: "api" }, computes: { c0: 1 } }] },
    });

    await logAnalyticsHandler(
      { query: 'foo "bar" baz', group_by: "service", compute: "count", environment: "production", timeframe: "1h", detail: "concise" },
      ctx,
    );

    const call = (ctx.provider.aggregateLogs as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(call.filter.query).toContain('"foo \\"bar\\" baz"');
  });
});
