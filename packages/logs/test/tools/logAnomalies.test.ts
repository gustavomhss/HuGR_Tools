import { describe, it, expect, vi } from "vitest";
import { logAnomaliesHandler } from "../../src/tools/logAnomalies.js";
import { createMockContext } from "./testHelpers.js";

describe("log_anomalies", () => {
  it("returns CSV with anomalous patterns", async () => {
    const ctx = createMockContext();
    (ctx.provider.aggregateLogs as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({
        data: {
          buckets: [
            { by: { "@message_pattern": "connection timeout" }, computes: { c0: 200 } },
            { by: { "@message_pattern": "request ok" }, computes: { c0: 100 } },
          ],
        },
      })
      .mockResolvedValueOnce({
        data: {
          buckets: [
            { by: { "@message_pattern": "connection timeout" }, computes: { c0: 50 } },
            { by: { "@message_pattern": "request ok" }, computes: { c0: 95 } },
          ],
        },
      });

    const result = await logAnomaliesHandler(
      { service: "api", environment: "production", timeframe: "1h", detail: "concise" },
      ctx,
    );

    expect(result.content).toContain("pattern,current_count,baseline_count,change_pct,status");
    expect(result.content).toContain("connection timeout");
    expect(result.content).toContain("spike");
  });

  it("throws noDataError when no current data", async () => {
    const ctx = createMockContext();
    (ctx.provider.aggregateLogs as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({ data: { buckets: [] } })
      .mockResolvedValueOnce({ data: { buckets: [] } });

    await expect(
      logAnomaliesHandler(
        { service: "api", environment: "production", timeframe: "1h", detail: "concise" },
        ctx,
      ),
    ).rejects.toThrow("No data found");
  });

  it("marks new patterns correctly", async () => {
    const ctx = createMockContext();
    (ctx.provider.aggregateLogs as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({
        data: {
          buckets: [
            { by: { "@message_pattern": "new error" }, computes: { c0: 50 } },
          ],
        },
      })
      .mockResolvedValueOnce({
        data: { buckets: [] },
      });

    const result = await logAnomaliesHandler(
      { service: "api", environment: "production", timeframe: "1h", detail: "concise" },
      ctx,
    );

    expect(result.content).toContain("new");
  });

  it("includes environment in query", async () => {
    const ctx = createMockContext();
    (ctx.provider.aggregateLogs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        buckets: [
          { by: { "@message_pattern": "Error *" }, computes: { c0: 50 } },
        ],
      },
    });

    await logAnomaliesHandler(
      { service: "api", environment: "staging", timeframe: "1h", detail: "concise" },
      ctx,
    );

    const call = (ctx.provider.aggregateLogs as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(call.filter.query).toContain("env:staging");
  });

  it("sorts rows by absolute change_pct descending", async () => {
    const ctx = createMockContext();
    // Current period: 3 patterns with different counts
    (ctx.provider.aggregateLogs as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({
        data: {
          buckets: [
            { by: { "@message_pattern": "low change" }, computes: { c0: 110 } },
            { by: { "@message_pattern": "big drop" }, computes: { c0: 10 } },
            { by: { "@message_pattern": "huge spike" }, computes: { c0: 500 } },
          ],
        },
      })
      // Baseline period: same patterns with baseline counts
      .mockResolvedValueOnce({
        data: {
          buckets: [
            { by: { "@message_pattern": "low change" }, computes: { c0: 100 } },   // +10%
            { by: { "@message_pattern": "big drop" }, computes: { c0: 200 } },      // -95%
            { by: { "@message_pattern": "huge spike" }, computes: { c0: 50 } },     // +900%
          ],
        },
      });

    const result = await logAnomaliesHandler(
      { service: "api", environment: "production", timeframe: "1h", detail: "concise" },
      ctx,
    );

    // Sort by abs(change_pct) desc: huge spike (900%), big drop (95%), low change (10%)
    const lines = result.content.split("\n").filter((l: string) => l.trim() !== "");
    const headerIdx = lines.findIndex((l: string) => l.includes("pattern,current_count"));
    expect(headerIdx).toBeGreaterThanOrEqual(0);

    // First data row should be "huge spike" (abs change_pct = 900%)
    expect(lines[headerIdx + 1]).toContain("huge spike");
    // Second data row should be "big drop" (abs change_pct = 95%)
    expect(lines[headerIdx + 2]).toContain("big drop");
    // Third data row should be "low change" (abs change_pct = 10%)
    expect(lines[headerIdx + 3]).toContain("low change");
  });

  it("calls aggregateLogs twice for current and baseline", async () => {
    const ctx = createMockContext();
    (ctx.provider.aggregateLogs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        buckets: [
          { by: { "@message_pattern": "Error *" }, computes: { c0: 50 } },
        ],
      },
    });

    await logAnomaliesHandler(
      { service: "api", environment: "production", timeframe: "1h", detail: "concise" },
      ctx,
    );

    // Should call aggregateLogs exactly 2 times (current + baseline)
    expect((ctx.provider.aggregateLogs as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(2);
  });

  it("truncates rows at maxResults boundary and hints contain Found or Showing", async () => {
    const ctx = createMockContext();
    const currentBuckets = Array.from({ length: 15 }, (_, i) => ({
      by: { "@message_pattern": `Pattern ${i}` },
      computes: { c0: 100 + i },
    }));
    const baselineBuckets = Array.from({ length: 15 }, (_, i) => ({
      by: { "@message_pattern": `Pattern ${i}` },
      computes: { c0: 50 },
    }));
    (ctx.provider.aggregateLogs as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({ data: { buckets: currentBuckets } })
      .mockResolvedValueOnce({ data: { buckets: baselineBuckets } });

    const result = await logAnomaliesHandler(
      { service: "api", environment: "production", timeframe: "1h", detail: "concise" },
      ctx,
    );

    // Concise mode maxResults=10, so only first 10 patterns should appear
    // Rows are sorted by abs(change_pct) descending, so Pattern 14 has highest change
    // Pattern with index 14: current=114, baseline=50 → change=128.0% (highest)
    // Pattern with index 0: current=100, baseline=50 → change=100.0% (lowest)
    // After sort, top 10 are patterns 14..5, pattern 4 (index 4) is 11th → excluded
    expect(result.content).toContain("Pattern 14");
    expect(result.content).toContain("Pattern 5");
    expect(result.content).not.toContain("Pattern 4");
    expect(result.content).not.toContain("Pattern 0");

    // M7: Verify hints contain "Found" or "Showing" (truncation hint wording)
    const hasFoundOrShowing = result.hints.some(
      (h: string) => h.includes("Found") || h.includes("Showing"),
    );
    expect(hasFoundOrShowing).toBe(true);
    // With 15 rows truncated to 10, it should say "Showing"
    expect(result.hints.some((h: string) => h.includes("Showing"))).toBe(true);
  });
});
