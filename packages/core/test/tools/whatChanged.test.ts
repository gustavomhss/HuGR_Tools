import { describe, it, expect, vi } from "vitest";
import { whatChangedHandler } from "../../src/tools/whatChanged.js";
import { createMockContext } from "./testHelpers.js";

describe("whatChangedHandler", () => {
  it("returns CSV content with changes when events exist", async () => {
    const now = Date.now();
    const ctx = createMockContext();
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({
      events: [
        {
          date_happened: Math.floor((now - 60_000) / 1000),
          title: "deploy v2.1.0",
          text: "Deployed v2.1.0 to production",
          tags: ["deployment"],
        },
      ],
    });

    const result = await whatChangedHandler(
      { service: "checkout", timeframe: "1h" },
      ctx,
    );

    expect(result.content).toContain("# what_changed response");
    expect(result.content).toContain("checkout");
    expect(result.content).toContain("timestamp,type,description,correlation");
    expect(result.hints).toBeInstanceOf(Array);
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws noDataError when no changes found", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({ events: [] });
    (ctx.provider.getDORAMetrics as ReturnType<typeof vi.fn>).mockResolvedValue({ data: { attributes: { count: 0 } } });
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([]);
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockResolvedValue({ series: [] });

    await expect(
      whatChangedHandler({ service: "ghost-svc", timeframe: "5m" }, ctx),
    ).rejects.toThrow("No data found");
  });

  it("includes deploy hints when deploys are detected", async () => {
    const now = Date.now();
    const ctx = createMockContext();
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({
      events: [
        {
          date_happened: Math.floor((now - 120_000) / 1000),
          title: "deploy",
          text: "Deployed v1.0",
          tags: ["deployment"],
        },
      ],
    });

    const result = await whatChangedHandler(
      { service: "api-gateway", timeframe: "15m" },
      ctx,
    );

    expect(result.hints).toEqual(
      expect.arrayContaining([
        expect.stringContaining("deploy"),
      ]),
    );
  });

  it("includes degradation hints when APIs fail", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("Events API down"));
    (ctx.provider.getDORAMetrics as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("DORA API down"));
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "high-error-rate", overall_state: "Alert", modified: new Date().toISOString() },
    ]);

    const result = await whatChangedHandler(
      { service: "payments", timeframe: "1h" },
      ctx,
    );

    expect(result.hints).toEqual(
      expect.arrayContaining([
        expect.stringContaining("Partial data"),
      ]),
    );
    expect(result.content).toContain("# what_changed response");
  });

  it("includes metric delta hints when error rate changes significantly", async () => {
    const now = Date.now();
    const ctx = createMockContext();
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({
      events: [{
        date_happened: Math.floor((now - 60_000) / 1000),
        title: "deploy",
        text: "Deployed v5.0",
        tags: ["deployment"],
      }],
    });
    // Different metric values for before vs after to trigger metric_shift
    let callCount = 0;
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockImplementation(() => {
      callCount++;
      // First call (before) = low, second call (after) = high → significant change
      const val = callCount % 2 === 1 ? 0.01 : 0.05;
      return Promise.resolve({ series: [{ pointlist: [[now, val]] }] });
    });

    const result = await whatChangedHandler(
      { service: "api", timeframe: "1h" },
      ctx,
    );

    expect(result.content).toContain("what_changed");
    // Should have at least the deploy in the output
    expect(result.hints.some((h) => h.includes("deploy"))).toBe(true);
  });

  it("returns detailed mode with more results", async () => {
    const now = Date.now();
    const ctx = createMockContext();
    const events = Array.from({ length: 15 }, (_, i) => ({
      date_happened: Math.floor((now - i * 60_000) / 1000),
      title: "config change",
      text: `Config update ${i}`,
      tags: ["config"],
    }));
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({ events });

    const result = await whatChangedHandler(
      { service: "gateway", timeframe: "1h", detail: "detailed" },
      ctx,
    );

    expect(result.content).toContain("detailed mode");
    expect(result.content).toContain("what_changed");
  });

  it("handles DORA data hint when deployments detected", async () => {
    const now = Date.now();
    const ctx = createMockContext();
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({
      events: [{
        date_happened: Math.floor((now - 60_000) / 1000),
        title: "deploy",
        text: "Deploy v1",
        tags: ["deployment"],
      }],
    });
    (ctx.provider.getDORAMetrics as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { attributes: { count: 5 } },
    });

    const result = await whatChangedHandler(
      { service: "checkout", timeframe: "1h" },
      ctx,
    );

    expect(result.hints).toEqual(expect.arrayContaining([
      expect.stringContaining("DORA:"),
    ]));
  });

  it("shows 'No deploy or config changes' when events empty and no degradation", async () => {
    const now = Date.now();
    const ctx = createMockContext();
    // Events return empty (no deploys/config changes)
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({ events: [] });
    // DORA returns 0
    (ctx.provider.getDORAMetrics as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { attributes: { count: 0 } },
    });
    // Monitors return data (so there's still rows to avoid noDataError)
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "latency-alert", overall_state: "Alert", modified: new Date(now - 60_000).toISOString() },
    ]);
    // Metrics with no significant change
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockResolvedValue({ series: [] });

    const result = await whatChangedHandler(
      { service: "api", timeframe: "1h" },
      ctx,
    );

    // events.length === 0 && degraded.length === 0 → "No deploy or config changes" hint
    expect(result.hints).toEqual(
      expect.arrayContaining([
        expect.stringContaining("No deploy or config changes"),
      ]),
    );
  });

  it("infers default deploy type for unrecognized event names", async () => {
    const now = Date.now();
    const ctx = createMockContext();
    // Event with name/tags that don't match deploy/config/feature patterns → default "deploy"
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({
      events: [
        {
          date_happened: Math.floor((now - 60_000) / 1000),
          title: "release cutover",
          text: "Release cutover started",
          tags: ["custom:release"],
        },
      ],
    });

    const result = await whatChangedHandler(
      { service: "api", timeframe: "1h" },
      ctx,
    );

    // inferEventType returns "deploy" as default (line 301)
    expect(result.content).toContain("deploy");
  });

  it("infers config_change and feature_flag event types", async () => {
    const now = Date.now();
    const ctx = createMockContext();
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({
      events: [
        {
          date_happened: Math.floor((now - 60_000) / 1000),
          title: "config update",
          text: "Configuration changed",
          tags: ["configuration"],
        },
        {
          date_happened: Math.floor((now - 120_000) / 1000),
          title: "feature toggle",
          text: "Feature flag enabled",
          tags: ["flag"],
        },
      ],
    });

    const result = await whatChangedHandler(
      { service: "api", timeframe: "1h" },
      ctx,
    );

    expect(result.content).toContain("config_change");
    expect(result.content).toContain("feature_flag");
  });

  it("creates metric_shift events for error_rate and latency changes", async () => {
    const now = Date.now();
    const ctx = createMockContext();
    // No deploy events, but monitors trigger to provide rows
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({ events: [] });
    (ctx.provider.getDORAMetrics as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { attributes: { count: 0 } },
    });
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([]);
    // Create large metric changes to trigger metric_shift events for both error_rate and latency
    let callCount = 0;
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockImplementation(() => {
      callCount++;
      // Calls 1-2: error_rate before=0.01, during=0.05 → +400% change > 10%
      // Calls 3-4: latency before=0.5, during=1.5 → +200% change > 20%
      if (callCount === 1) return Promise.resolve({ series: [{ pointlist: [[now, 0.01]] }] });
      if (callCount === 2) return Promise.resolve({ series: [{ pointlist: [[now, 0.05]] }] });
      if (callCount === 3) return Promise.resolve({ series: [{ pointlist: [[now, 0.5]] }] });
      if (callCount === 4) return Promise.resolve({ series: [{ pointlist: [[now, 1.5]] }] });
      return Promise.resolve({ series: [] });
    });

    const result = await whatChangedHandler(
      { service: "api", timeframe: "1h" },
      ctx,
    );

    expect(result.content).toContain("metric_shift");
    // Both error_rate and latency shifts should be in hints
    expect(result.hints.some((h) => h.includes("error_rate"))).toBe(true);
    expect(result.hints.some((h) => h.includes("latency"))).toBe(true);
  });

  it("handles monitors with missing name and state fields", async () => {
    const now = Date.now();
    const ctx = createMockContext();
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({ events: [] });
    (ctx.provider.getDORAMetrics as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { attributes: { count: 0 } },
    });
    // Monitor with missing name and overall_state → triggers ?? fallbacks (line 227)
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { modified: new Date(now - 60_000).toISOString() },
    ]);
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockResolvedValue({ series: [] });

    const result = await whatChangedHandler(
      { service: "api", timeframe: "1h" },
      ctx,
    );

    // Should use fallback "monitor" and "unknown"
    expect(result.content).toContain("monitor");
  });

  it("formats millisecond values >= 1 with ms suffix", async () => {
    const now = Date.now();
    const ctx = createMockContext();
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({
      events: [{
        date_happened: Math.floor((now - 60_000) / 1000),
        title: "deploy",
        text: "Deploy v1",
        tags: ["deployment"],
      }],
    });
    // Return latency values >= 1 to trigger formatMs val >= 1 path (line 323)
    // Need before and after with > 20% change to create a metric_shift event
    let callCount = 0;
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockImplementation(() => {
      callCount++;
      // For error rate queries (calls 1-2): return small values
      // For latency queries (calls 3-4): return values >= 1 with > 20% change
      if (callCount <= 2) {
        return Promise.resolve({ series: [{ pointlist: [[now, 0.01]] }] });
      }
      // Latency: before=1.0, after=2.0 → 100% change → triggers metric_shift
      const val = callCount % 2 === 1 ? 1.0 : 2.0;
      return Promise.resolve({ series: [{ pointlist: [[now, val]] }] });
    });

    const result = await whatChangedHandler(
      { service: "api", timeframe: "1h" },
      ctx,
    );

    expect(result.content).toContain("what_changed");
    // The latency metric_shift description should contain "ms" formatted values
    // formatMs(1.0) → "1ms", formatMs(2.0) → "2ms"
    expect(result.hints.some((h) => h.includes("ms"))).toBe(true);
  });

  it("handles rapid deploys hint when more than 3 deploys", async () => {
    const now = Date.now();
    const ctx = createMockContext();
    const events = Array.from({ length: 5 }, (_, i) => ({
      date_happened: Math.floor((now - i * 60_000) / 1000),
      title: `deploy v${i}`,
      text: `Deploy v${i}`,
      tags: ["deployment"],
    }));
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({ events });

    const result = await whatChangedHandler(
      { service: "api", timeframe: "1h" },
      ctx,
    );

    expect(result.hints).toEqual(
      expect.arrayContaining([
        expect.stringContaining("rapid deployment pattern"),
      ]),
    );
  });
});
