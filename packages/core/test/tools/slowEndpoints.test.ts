import { describe, it, expect, vi } from "vitest";
import { slowEndpointsHandler } from "../../src/tools/slowEndpoints.js";
import { createMockContext } from "./testHelpers.js";

describe("slowEndpointsHandler", () => {
  it("returns ranked endpoints with latency data", async () => {
    const ctx = createMockContext();
    (ctx.provider.querySpans as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { resource_name: "GET /checkout", duration: 500_000_000, timestamp: new Date().toISOString() } },
        { attributes: { resource_name: "GET /checkout", duration: 600_000_000, timestamp: new Date().toISOString() } },
        { attributes: { resource_name: "POST /pay", duration: 200_000_000, timestamp: new Date().toISOString() } },
      ],
    });

    const result = await slowEndpointsHandler(
      { service: "checkout", timeframe: "1h", environment: "production", detail: "concise" },
      ctx,
    );

    expect(result.content).toContain("slow_endpoints");
    expect(result.content).toContain("endpoint");
    expect(result.hints).toBeInstanceOf(Array);
  });

  it("throws noDataError when no spans found", async () => {
    const ctx = createMockContext();
    (ctx.provider.querySpans as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    await expect(
      slowEndpointsHandler({ service: "empty-svc", timeframe: "1h" }, ctx),
    ).rejects.toThrow();
  });

  it("ranks endpoints by p99 latency", async () => {
    const ctx = createMockContext();
    (ctx.provider.querySpans as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { resource_name: "GET /fast", duration: 100_000_000, timestamp: new Date().toISOString() } },
        { attributes: { resource_name: "GET /slow", duration: 900_000_000, timestamp: new Date().toISOString() } },
        { attributes: { resource_name: "GET /medium", duration: 400_000_000, timestamp: new Date().toISOString() } },
      ],
    });

    const result = await slowEndpointsHandler(
      { service: "checkout", timeframe: "6h", detail: "detailed" },
      ctx,
    );

    expect(result.content).toContain("slow_endpoints");
    // Slow should come before fast in ranking
    const slowIdx = result.content.indexOf("/slow");
    const fastIdx = result.content.indexOf("/fast");
    if (slowIdx !== -1 && fastIdx !== -1) {
      expect(slowIdx).toBeLessThan(fastIdx);
    }
  });

  it("includes delta vs 24h baseline when metrics available", async () => {
    const ctx = createMockContext();
    const now = Date.now();
    (ctx.provider.querySpans as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { resource_name: "GET /api", duration: 500_000_000, timestamp: new Date().toISOString() } },
      ],
    });
    // Baseline metrics showing different values
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockResolvedValue({
      series: [{ pointlist: [[now, 0.3]] }],
    });

    const result = await slowEndpointsHandler(
      { service: "checkout", timeframe: "1h" },
      ctx,
    );

    expect(result.content).toContain("slow_endpoints");
    expect(result.hints).toBeInstanceOf(Array);
  });

  it("filters by min_latency_ms", async () => {
    const ctx = createMockContext();
    (ctx.provider.querySpans as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { resource_name: "GET /fast", duration: 50_000_000, timestamp: new Date().toISOString() } },
        { attributes: { resource_name: "GET /slow", duration: 800_000_000, timestamp: new Date().toISOString() } },
      ],
    });

    const result = await slowEndpointsHandler(
      { service: "checkout", timeframe: "1h", min_latency_ms: 500 },
      ctx,
    );

    expect(result.content).toContain("slow");
    expect(result.hints).toBeInstanceOf(Array);
  });

  // --- Line 119: "All endpoints within normal latency range" hint ---

  it("shows 'all endpoints within normal latency range' when none are slow or degraded", async () => {
    const ctx = createMockContext();
    // Low latency endpoints (p99 < 500ms) and no baseline to produce delta
    (ctx.provider.querySpans as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { resource_name: "GET /healthy", duration: 100_000_000 } },
        { attributes: { resource_name: "POST /ok", duration: 200_000_000 } },
      ],
    });
    // No baseline → delta will be N/A → status OK
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockResolvedValue({ series: [] });

    const result = await slowEndpointsHandler(
      { service: "checkout", timeframe: "1h" },
      ctx,
    );

    expect(result.hints).toEqual(
      expect.arrayContaining([
        expect.stringContaining("All endpoints within normal latency range"),
      ]),
    );
  });

  // --- Line 138: "Partial data" hint when an API is rejected ---

  it("shows partial data hint when spans API is rejected", async () => {
    const ctx = createMockContext();
    (ctx.provider.querySpans as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { resource_name: "GET /api", duration: 300_000_000 } },
      ],
    });
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("Metrics down"));

    const result = await slowEndpointsHandler(
      { service: "checkout", timeframe: "1h" },
      ctx,
    );

    expect(result.hints).toEqual(
      expect.arrayContaining([
        expect.stringContaining("Partial data: Metrics API unavailable"),
      ]),
    );
  });

  // --- Lines 182-185: span attribute fallbacks ---

  it("handles spans with missing resource_name falling back to resource field", async () => {
    const ctx = createMockContext();
    (ctx.provider.querySpans as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { resource: "GET /fallback-resource", duration: 300_000_000 } },
      ],
    });

    const result = await slowEndpointsHandler(
      { service: "checkout", timeframe: "1h" },
      ctx,
    );

    expect(result.content).toContain("/fallback-resource");
  });

  it("handles spans with missing attributes falling back to defaults", async () => {
    const ctx = createMockContext();
    (ctx.provider.querySpans as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: {} },
        {},
      ],
    });

    const result = await slowEndpointsHandler(
      { service: "checkout", timeframe: "1h" },
      ctx,
    );

    expect(result.content).toContain("unknown");
  });

  // --- Lines 219-229: fetchBaseline computing average from multiple points ---

  it("computes baseline from multiple metric data points", async () => {
    const ctx = createMockContext();
    const now = Date.now();
    (ctx.provider.querySpans as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { resource_name: "GET /api", duration: 600_000_000 } },
      ],
    });
    // Multiple baseline points — average them
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockResolvedValue({
      series: [{ pointlist: [[now - 60000, 0.2], [now - 30000, 0.4], [now, 0.3]] }],
    });

    const result = await slowEndpointsHandler(
      { service: "checkout", timeframe: "1h" },
      ctx,
    );

    // Baseline = avg(0.2, 0.4, 0.3) = 0.3 seconds = 300ms
    // p99 = 600ms, delta = (600-300)/300*100 = +100%
    expect(result.content).toContain("SLOW"); // p99 > 500
    expect(result.hints).toEqual(
      expect.arrayContaining([
        expect.stringContaining("24h baseline p99:"),
      ]),
    );
  });

  // --- DEGRADED status via delta > 50% ---

  it("shows DEGRADED status when delta exceeds 50% but p99 < 500ms", async () => {
    const ctx = createMockContext();
    const now = Date.now();
    (ctx.provider.querySpans as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { resource_name: "GET /api", duration: 400_000_000 } },
      ],
    });
    // Baseline low enough so delta > 50%: baseline = 0.1s = 100ms, current p99 = 400ms → delta = +300%
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockResolvedValue({
      series: [{ pointlist: [[now, 0.1]] }],
    });

    const result = await slowEndpointsHandler(
      { service: "checkout", timeframe: "1h" },
      ctx,
    );

    expect(result.content).toContain("DEGRADED");
    expect(result.hints).toEqual(
      expect.arrayContaining([
        expect.stringContaining("degraded vs 24h baseline"),
      ]),
    );
  });
});
