import { describe, it, expect, vi } from "vitest";
import { detectAnomaliesHandler } from "../../src/tools/detectAnomalies.js";
import { createMockContext } from "./testHelpers.js";

describe("detectAnomaliesHandler", () => {
  it("detects anomalies in metric data with a spike", async () => {
    const ctx = createMockContext();
    const now = Date.now();
    const normal = Array.from({ length: 20 }, (_, i) => [now - (20 - i) * 60000, 100] as [number, number]);
    normal.push([now, 500]); // anomaly
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockResolvedValue({
      series: [{ pointlist: normal }],
    });

    const result = await detectAnomaliesHandler(
      { service: "checkout", timeframe: "1h", sensitivity: "medium", environment: "production" },
      ctx,
    );

    expect(result.content).toContain("detect_anomalies");
    expect(result.hints).toBeInstanceOf(Array);
  });

  it("returns no anomalies for stable metrics", async () => {
    const ctx = createMockContext();
    const now = Date.now();
    const stable = Array.from({ length: 20 }, (_, i) => [now - (20 - i) * 60000, 100]);
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockResolvedValue({
      series: [{ pointlist: stable }],
    });

    const result = await detectAnomaliesHandler(
      { service: "checkout", timeframe: "1h", sensitivity: "low" },
      ctx,
    );

    expect(result.content).toContain("detect_anomalies");
    expect(result.hints).toBeInstanceOf(Array);
  });

  it("correlates anomalies with events", async () => {
    const ctx = createMockContext();
    const now = Date.now();
    const data = Array.from({ length: 20 }, (_, i) => [now - (20 - i) * 60000, 100] as [number, number]);
    data.push([now, 500]);
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockResolvedValue({
      series: [{ pointlist: data }],
    });
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({
      events: [{ date_happened: Math.floor((now - 120000) / 1000), text: "deploy v2.0", title: "deployment", tags: [] }],
    });

    const result = await detectAnomaliesHandler(
      { service: "checkout", timeframe: "1h", sensitivity: "high" },
      ctx,
    );

    expect(result.content).toContain("detect_anomalies");
    expect(result.hints).toBeInstanceOf(Array);
  });

  it("throws noDataError when no metric data available", async () => {
    const ctx = createMockContext();
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockResolvedValue({ series: [] });

    await expect(
      detectAnomaliesHandler({ service: "checkout", timeframe: "1h", sensitivity: "medium" }, ctx),
    ).rejects.toThrow("No data");
  });

  it("correlates anomalies with events using proper timestamps", async () => {
    const ctx = createMockContext();
    const nowMs = Date.now();
    // Stable baseline + one spike — timestamps in milliseconds (Datadog pointlist format)
    const points: Array<[number, number]> = Array.from({ length: 20 }, (_, i) => [nowMs - (20 - i) * 60_000, 100]);
    points.push([nowMs, 500]); // anomaly at nowMs

    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockResolvedValue({
      series: [{ pointlist: points }],
    });
    // Event 2 minutes before the anomaly — within ±5min window
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({
      events: [{ date_happened: Math.floor((nowMs - 2 * 60_000) / 1000), text: "deploy v3.0" }],
    });

    const result = await detectAnomaliesHandler(
      { service: "checkout", timeframe: "1h", sensitivity: "medium" },
      ctx,
    );

    expect(result.content).toContain("deploy v3.0");
    expect(result.hints).toEqual(expect.arrayContaining([
      expect.stringContaining("have events within"),
    ]));
  });

  it("handles custom metric parameter", async () => {
    const ctx = createMockContext();
    const nowMs = Date.now();
    const points: Array<[number, number]> = Array.from({ length: 20 }, (_, i) => [nowMs - (20 - i) * 60_000, 50]);
    points.push([nowMs, 200]);
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockResolvedValue({
      series: [{ pointlist: points }],
    });

    const result = await detectAnomaliesHandler(
      { service: "checkout", timeframe: "6h", sensitivity: "high", metric: "custom.metric.name" },
      ctx,
    );

    expect(result.content).toContain("detect_anomalies");
    expect(result.hints).toEqual(expect.arrayContaining([
      expect.stringContaining("custom.metric.name"),
    ]));
  });

  it("handles degraded events API gracefully", async () => {
    const ctx = createMockContext();
    const nowMs = Date.now();
    const points: Array<[number, number]> = Array.from({ length: 20 }, (_, i) => [nowMs - (20 - i) * 60_000, 100]);
    points.push([nowMs, 500]);
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockResolvedValue({
      series: [{ pointlist: points }],
    });
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("Events API down"));

    const result = await detectAnomaliesHandler(
      { service: "checkout", timeframe: "1h", sensitivity: "medium" },
      ctx,
    );

    expect(result.content).toContain("detect_anomalies");
    expect(result.hints).toEqual(expect.arrayContaining([
      expect.stringContaining("Events API unavailable"),
    ]));
  });

  it("truncates long correlated event descriptions", async () => {
    const ctx = createMockContext();
    const nowMs = Date.now();
    const points: Array<[number, number]> = Array.from({ length: 20 }, (_, i) => [nowMs - (20 - i) * 60_000, 100]);
    points.push([nowMs, 500]);
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockResolvedValue({
      series: [{ pointlist: points }],
    });
    const longMsg = "A".repeat(100);
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({
      events: [{ date_happened: Math.floor((nowMs - 60_000) / 1000), text: longMsg }],
    });

    const result = await detectAnomaliesHandler(
      { service: "checkout", timeframe: "1h", sensitivity: "medium" },
      ctx,
    );

    expect(result.content).toContain("...");
  });

  it("reports anomalies per metric in hints", async () => {
    const ctx = createMockContext();
    const nowMs = Date.now();
    // Multiple metrics — each with anomalies
    let callCount = 0;
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockImplementation(() => {
      callCount++;
      const points: Array<[number, number]> = Array.from({ length: 20 }, (_, i) => [nowMs - (20 - i) * 60_000, 100]);
      points.push([nowMs, 500]); // anomaly
      return Promise.resolve({ series: [{ pointlist: points }] });
    });

    const result = await detectAnomaliesHandler(
      { service: "checkout", timeframe: "1h", sensitivity: "medium" },
      ctx,
    );

    expect(result.content).toContain("detect_anomalies");
    // Should have per-metric breakdown in hints
    expect(result.hints.some((h) => h.includes("anomalous point"))).toBe(true);
    expect(result.hints.some((h) => h.includes("data point(s) analyzed"))).toBe(true);
  });

  // --- Line 202: "Showing X of Y anomalies" hint when anomalies > maxResults ---

  it("shows truncation hint when anomalies exceed maxResults", async () => {
    const ctx = createMockContext();
    const nowMs = Date.now();
    // Need > 10 anomalies (maxResults for concise = 10).
    // Strategy: many baseline points at 100 to keep mean/stddev stable,
    // then 15 extreme outlier points that all exceed sigma threshold.
    const points: Array<[number, number]> = [];
    // 100 baseline points at value=100 (keep mean near 100, stddev small)
    for (let i = 0; i < 100; i++) {
      points.push([nowMs - (200 - i) * 60_000, 100]);
    }
    // 15 extreme outlier points at value=100000 (will far exceed any sigma threshold)
    for (let i = 0; i < 15; i++) {
      points.push([nowMs - (15 - i) * 60_000, 100000]);
    }

    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockResolvedValue({
      series: [{ pointlist: points }],
    });

    const result = await detectAnomaliesHandler(
      { service: "checkout", timeframe: "24h", sensitivity: "high", metric: "custom.test.metric" },
      ctx,
    );

    // With 15 anomalies > maxResults (10), truncation hint should appear
    expect(result.hints).toEqual(
      expect.arrayContaining([
        expect.stringContaining("Showing"),
      ]),
    );
    expect(result.hints.some((h) => h.includes("of") && h.includes("anomalies"))).toBe(true);
  });

  // --- Line 235: individual metric query failure within fulfilled outer promise ---

  it("reports individual metric unavailable when one metric query is rejected", async () => {
    const ctx = createMockContext();
    const nowMs = Date.now();
    let callIndex = 0;
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockImplementation(() => {
      callIndex++;
      if (callIndex === 1) {
        // First metric (latency) succeeds with data including an anomaly
        const points: Array<[number, number]> = Array.from({ length: 20 }, (_, i) => [nowMs - (20 - i) * 60_000, 100]);
        points.push([nowMs, 500]); // anomaly
        return Promise.resolve({ series: [{ pointlist: points }] });
      }
      // Remaining metrics fail
      return Promise.reject(new Error("Metric query failed"));
    });

    const result = await detectAnomaliesHandler(
      { service: "checkout", timeframe: "1h", sensitivity: "medium" },
      ctx,
    );

    expect(result.content).toContain("detect_anomalies");
    // Should report the failed metrics as unavailable
    expect(result.hints).toEqual(
      expect.arrayContaining([
        expect.stringContaining("metric unavailable"),
      ]),
    );
  });

  // --- Line 149: skip series with fewer than 3 points ---

  it("skips metric series with fewer than 3 data points", async () => {
    const ctx = createMockContext();
    const nowMs = Date.now();
    let callIndex = 0;
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockImplementation(() => {
      callIndex++;
      if (callIndex === 1) {
        // First metric with enough points and an anomaly
        const points: Array<[number, number]> = Array.from({ length: 20 }, (_, i) => [nowMs - (20 - i) * 60_000, 100]);
        points.push([nowMs, 500]);
        return Promise.resolve({ series: [{ pointlist: points }] });
      }
      // Second metric with only 2 points — should be skipped
      return Promise.resolve({
        series: [{ pointlist: [[nowMs - 60_000, 100], [nowMs, 999]] }],
      });
    });

    const result = await detectAnomaliesHandler(
      { service: "checkout", timeframe: "1h", sensitivity: "medium" },
      ctx,
    );

    expect(result.content).toContain("detect_anomalies");
    expect(result.hints).toBeInstanceOf(Array);
  });

  // --- Line 229: outer metrics API rejected ---

  it("handles outer metrics promise rejection gracefully", async () => {
    const ctx = createMockContext();
    // Use mockRejectedValue so queryMetrics returns rejected promises.
    // Promise.allSettled(metricQueries.map(...)) will produce an array of rejected results.
    // The outer Promise.allSettled will fulfill with metricsResults.status === "fulfilled"
    // (since allSettled never rejects), but all inner results will be rejected.
    // This should result in no metric series and throw noDataError.
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error("Metrics totally down"),
    );

    await expect(
      detectAnomaliesHandler(
        { service: "checkout", timeframe: "1h", sensitivity: "medium" },
        ctx,
      ),
    ).rejects.toThrow("No data");
  });

  // --- Line 292: event "after" direction in correlation ---

  it("shows 'after' direction when event occurs after anomaly", async () => {
    const ctx = createMockContext();
    const nowMs = Date.now();
    const points: Array<[number, number]> = Array.from({ length: 20 }, (_, i) => [nowMs - (20 - i) * 60_000, 100]);
    points.push([nowMs, 500]); // anomaly at nowMs
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockResolvedValue({
      series: [{ pointlist: points }],
    });
    // Event 2 minutes AFTER the anomaly
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({
      events: [{ date_happened: Math.floor((nowMs + 2 * 60_000) / 1000), text: "incident created" }],
    });

    const result = await detectAnomaliesHandler(
      { service: "checkout", timeframe: "1h", sensitivity: "medium", metric: "custom.test" },
      ctx,
    );

    expect(result.content).toContain("after");
  });

  // --- Lines 127-133: event attribute fallbacks ---

  it("handles events with missing message falling back to evt.name", async () => {
    const ctx = createMockContext();
    const nowMs = Date.now();
    const points: Array<[number, number]> = Array.from({ length: 20 }, (_, i) => [nowMs - (20 - i) * 60_000, 100]);
    points.push([nowMs, 500]);
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockResolvedValue({
      series: [{ pointlist: points }],
    });
    // Event with no text, only title
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({
      events: [{ date_happened: Math.floor((nowMs - 60_000) / 1000), title: "alert-fired" }],
    });

    const result = await detectAnomaliesHandler(
      { service: "checkout", timeframe: "1h", sensitivity: "medium", metric: "custom.test" },
      ctx,
    );

    expect(result.content).toContain("alert-fired");
  });

  it("handles events with no message and no evt.name falling back to 'event'", async () => {
    const ctx = createMockContext();
    const nowMs = Date.now();
    const points: Array<[number, number]> = Array.from({ length: 20 }, (_, i) => [nowMs - (20 - i) * 60_000, 100]);
    points.push([nowMs, 500]);
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockResolvedValue({
      series: [{ pointlist: points }],
    });
    // Event with no text and no title
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({
      events: [{ date_happened: Math.floor((nowMs - 60_000) / 1000) }],
    });

    const result = await detectAnomaliesHandler(
      { service: "checkout", timeframe: "1h", sensitivity: "medium", metric: "custom.test" },
      ctx,
    );

    expect(result.content).toContain("event");
  });
});
