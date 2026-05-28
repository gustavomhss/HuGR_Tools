import { describe, it, expect, vi } from "vitest";
import { spanAnalysisHandler } from "../../src/tools/spanAnalysis.js";
import { createMockContext } from "./testHelpers.js";

describe("span_analysis", () => {
  it("returns CSV with span type breakdown", async () => {
    const ctx = createMockContext();
    (ctx.provider.aggregateSpans as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        buckets: [
          { by: { "@span.type": "web" }, computes: { c0: 100, c1: 50_000_000 } },
          { by: { "@span.type": "sql" }, computes: { c0: 50, c1: 200_000_000 } },
          { by: { "@span.type": "http" }, computes: { c0: 30, c1: 80_000_000 } },
        ],
      },
    });

    const result = await spanAnalysisHandler(
      { service: "web-api", timeframe: "1h", environment: "production", detail: "concise" },
      ctx,
    );

    expect(result.content).toContain("span_type,count,avg_duration_ms,pct_of_total");
    expect(result.content).toContain("web");
    expect(result.content).toContain("sql");
    expect(result.hints.some((h) => h.includes("Top span type: web"))).toBe(true);
  });

  it("throws noDataError when no buckets", async () => {
    const ctx = createMockContext();
    (ctx.provider.aggregateSpans as ReturnType<typeof vi.fn>).mockResolvedValue({ data: { buckets: [] } });

    await expect(
      spanAnalysisHandler({ service: "svc", timeframe: "1h", environment: "production", detail: "concise" }, ctx),
    ).rejects.toThrow("No data found");
  });

  it("sorts by count descending", async () => {
    const ctx = createMockContext();
    (ctx.provider.aggregateSpans as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        buckets: [
          { by: { "@span.type": "http" }, computes: { c0: 10, c1: 50_000_000 } },
          { by: { "@span.type": "web" }, computes: { c0: 100, c1: 50_000_000 } },
        ],
      },
    });

    const result = await spanAnalysisHandler(
      { service: "svc", timeframe: "1h", environment: "production", detail: "concise" },
      ctx,
    );

    const lines = result.content.split("\n").filter((l) => l.includes(",") && !l.startsWith("#"));
    // First data line (after header) should be web (100), not http (10)
    expect(lines[1]).toMatch(/^web,/);
  });
});
