import { describe, it, expect, vi } from "vitest";
import { incidentTimelineHandler } from "../../src/tools/incidentTimeline.js";
import { createMockContext } from "./testHelpers.js";

describe("incidentTimelineHandler", () => {
  it("returns chronological YAML timeline", async () => {
    const ctx = createMockContext();
    const now = new Date();
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({
      events: [{ date_happened: Math.floor(now.getTime() / 1000), text: "deploy v1.2", title: "deployment", tags: [] }],
    });
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "error-rate", overall_state: "Alert", modified: now.toISOString() },
    ]);

    const result = await incidentTimelineHandler(
      { service: "checkout", start_time: now.toISOString(), duration: "1h", environment: "production" },
      ctx,
    );

    expect(result.content).toContain("incident_timeline");
    expect(result.content).toContain("timeline");
    expect(result.hints).toBeInstanceOf(Array);
  });

  it("auto-detects start time when not provided", async () => {
    const ctx = createMockContext();
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "latency-alert", overall_state: "Alert", modified: new Date(Date.now() - 600_000).toISOString() },
    ]);

    const result = await incidentTimelineHandler(
      { service: "checkout", duration: "2h" },
      ctx,
    );

    expect(result.content).toContain("incident_timeline");
    expect(result.hints).toBeInstanceOf(Array);
  });

  it("throws when no events found", async () => {
    const ctx = createMockContext();
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([]);

    await expect(
      incidentTimelineHandler({ service: "empty-svc", duration: "1h" }, ctx),
    ).rejects.toThrow();
  });

  it("builds rich timeline with multiple event types, sorted chronologically", async () => {
    const ctx = createMockContext();
    const t0 = new Date("2026-03-07T10:00:00Z");
    const t1 = new Date("2026-03-07T10:05:00Z");
    const t2 = new Date("2026-03-07T10:20:00Z");
    const t3 = new Date("2026-03-07T10:45:00Z");

    // Deploy events
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({
      events: [
        { date_happened: Math.floor(t0.getTime() / 1000), text: "deploy v2.1", tags: [] },
        { date_happened: Math.floor(t2.getTime() / 1000), title: "rollback v2.0", tags: [] },
      ],
    });

    // Monitor transitions
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "error-rate-spike", overall_state: "Alert", modified: t1.toISOString() },
      { name: "cpu-high", overall_state: "Warn", modified: t3.toISOString() },
    ]);

    // Incident updates
    (ctx.provider.getIncidents as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          attributes: {
            title: "Checkout outage",
            modified: t2.toISOString(),
            created: t1.toISOString(),
            status: "active",
            fields: { severity: { value: "SEV-1" } },
          },
        },
      ],
    });

    // Log spikes — enough logs in one bucket to trigger spike detection
    const logTimestamp = t1.toISOString();
    const logEntries = Array.from({ length: 10 }, (_, i) => ({
      attributes: { message: `NullPointerException in handler ${i}`, timestamp: logTimestamp },
    }));
    (ctx.provider.searchLogs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: logEntries,
    });

    const result = await incidentTimelineHandler(
      { service: "checkout", start_time: t0.toISOString(), duration: "2h", environment: "production" },
      ctx,
    );

    // Should contain deploy, monitor, incident, and log events
    expect(result.content).toContain("deploy");
    expect(result.content).toContain("deploy v2.1");
    expect(result.content).toContain("rollback v2.0");
    expect(result.content).toContain("error-rate-spike");
    expect(result.content).toContain("cpu-high");
    expect(result.content).toContain("Checkout outage");
    expect(result.content).toContain("SEV-1");
    expect(result.content).toContain("log_spike");

    // Hints should contain counts for each type
    const hints = result.hints as string[];
    expect(hints.some((h: string) => h.includes("deploy(s)"))).toBe(true);
    expect(hints.some((h: string) => h.includes("monitor transition(s)"))).toBe(true);
    expect(hints.some((h: string) => h.includes("error log spike(s)"))).toBe(true);
    expect(hints.some((h: string) => h.includes("incident update(s)"))).toBe(true);
  });

  it("sorts timeline entries by timestamp with relative T+N labels", async () => {
    const ctx = createMockContext();
    const t0 = new Date("2026-03-07T08:00:00Z");
    const t5min = new Date("2026-03-07T08:05:00Z");
    const t30min = new Date("2026-03-07T08:30:00Z");
    const t90min = new Date("2026-03-07T09:30:00Z");

    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({
      events: [
        { date_happened: Math.floor(t30min.getTime() / 1000), text: "deploy v3", tags: [] },
        { date_happened: Math.floor(t0.getTime() / 1000), text: "deploy v2", tags: [] },
      ],
    });
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "alert-1", overall_state: "Alert", modified: t5min.toISOString() },
      { name: "alert-2", overall_state: "Alert", modified: t90min.toISOString() },
    ]);

    const result = await incidentTimelineHandler(
      { service: "web-api", start_time: t0.toISOString(), duration: "2h", environment: "production" },
      ctx,
    );

    // Relative time formatting: T+0, T+5min, T+30min, T+1h30min
    expect(result.content).toContain("T+0");
    expect(result.content).toContain("T+5min");
    expect(result.content).toContain("T+30min");
    expect(result.content).toContain("T+1h30min");
  });

  it("auto-detects start from metric_shift when no monitor_alert exists", async () => {
    const ctx = createMockContext();
    const metricTime = Date.now() - 30 * 60_000;
    // No monitor alerts
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([]);
    // No deploy events
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({ events: [] });
    // No incidents
    (ctx.provider.getIncidents as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    // No log spikes
    (ctx.provider.searchLogs as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    // Metric shift: error rate jumps 50% (before=0.02, after=0.03)
    const midpoint = (Date.now() - 60 * 60_000) + (60 * 60_000 / 2);
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockImplementation(
      (query: string, _from: number, _to: number) => {
        if (query.includes("errors")) {
          // First call (before period): low error rate
          // Second call (after period): high error rate
          if (_to <= midpoint + 1000) {
            return Promise.resolve({ series: [{ pointlist: [[_from, 0.02]] }] });
          }
          return Promise.resolve({ series: [{ pointlist: [[_from, 0.05]] }] });
        }
        // Latency — no shift
        return Promise.resolve({ series: [{ pointlist: [[_from, 0.1]] }] });
      },
    );

    const result = await incidentTimelineHandler(
      { service: "data-svc", duration: "2h" },
      ctx,
    );

    expect(result.content).toContain("metric_shift");
    const hints = result.hints as string[];
    expect(hints.some((h: string) => h.includes("Auto-detected incident start"))).toBe(true);
    expect(hints.some((h: string) => h.includes("metric shift(s)"))).toBe(true);
  });

  it("uses default duration for unknown duration string", async () => {
    const ctx = createMockContext();
    const now = new Date();
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "mon-1", overall_state: "Alert", modified: now.toISOString() },
    ]);

    // Should default to 2h when unknown duration provided
    const result = await incidentTimelineHandler(
      { service: "checkout", start_time: now.toISOString(), duration: "99h" as any },
      ctx,
    );

    expect(result.content).toContain("incident_timeline");
  });

  it("handles degraded APIs gracefully with completeness hints", async () => {
    const ctx = createMockContext();
    const now = new Date();

    // Events and logs APIs fail
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("Events API timeout"));
    (ctx.provider.searchLogs as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("Logs API timeout"));
    (ctx.provider.getIncidents as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("Incidents API error"));

    // Monitors still work
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "db-latency", overall_state: "Alert", modified: now.toISOString() },
    ]);

    const result = await incidentTimelineHandler(
      { service: "checkout", start_time: now.toISOString(), duration: "1h", environment: "staging" },
      ctx,
    );

    expect(result.content).toContain("data_completeness");
    expect(result.content).toContain("unavailable");
    expect(result.content).toContain("ok");

    const hints = result.hints as string[];
    expect(hints.some((h: string) => h.includes("Partial data: events API unavailable"))).toBe(true);
    expect(hints.some((h: string) => h.includes("Partial data: logs API unavailable"))).toBe(true);
    expect(hints.some((h: string) => h.includes("Partial data: incidents API unavailable"))).toBe(true);
  });

  it("formats relative time for exact hours", async () => {
    const ctx = createMockContext();
    const t0 = new Date("2026-03-07T08:00:00Z");
    const t1h = new Date("2026-03-07T09:00:00Z");

    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({
      events: [
        { date_happened: Math.floor(t0.getTime() / 1000), text: "deploy start", tags: [] },
        { date_happened: Math.floor(t1h.getTime() / 1000), text: "deploy end", tags: [] },
      ],
    });

    const result = await incidentTimelineHandler(
      { service: "api", start_time: t0.toISOString(), duration: "2h" },
      ctx,
    );

    // Exact 1-hour offset → T+1h (no minutes suffix)
    expect(result.content).toContain("T+1h");
    // Should NOT contain T+1h0min
    expect(result.content).not.toContain("T+1h0min");
  });

  it("handles deploy events with evt.name fallback when message is missing", async () => {
    const ctx = createMockContext();
    const nowSec = Math.floor(Date.now() / 1000);
    const nowIso = new Date(nowSec * 1000).toISOString();

    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({
      events: [
        { date_happened: nowSec, title: "config update v3", tags: [] },
        { date_happened: nowSec, tags: [] },
      ],
    });

    const result = await incidentTimelineHandler(
      { service: "web", start_time: nowIso, duration: "1h" },
      ctx,
    );

    // evt.name fallback
    expect(result.content).toContain("config update v3");
    // final fallback to "deployment"
    expect(result.content).toContain("deployment");
  });

  it("detects metric shifts for error rate and latency", async () => {
    const ctx = createMockContext();
    const t0 = new Date("2026-03-07T10:00:00Z");

    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({ events: [] });
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([]);
    (ctx.provider.getIncidents as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (ctx.provider.searchLogs as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    // Mock metrics: error rate +150% change, latency +100% change
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockImplementation(
      (query: string, from: number, to: number) => {
        if (query.includes("errors")) {
          // Before period: 0.02, After period: 0.05
          const midpoint = new Date("2026-03-07T11:00:00Z").getTime();
          if (to <= midpoint) {
            return Promise.resolve({ series: [{ pointlist: [[from, 0.02]] }] });
          }
          return Promise.resolve({ series: [{ pointlist: [[from, 0.05]] }] });
        }
        if (query.includes("duration")) {
          // Before period: 100ms, After period: 300ms
          const midpoint = new Date("2026-03-07T11:00:00Z").getTime();
          if (to <= midpoint) {
            return Promise.resolve({ series: [{ pointlist: [[from, 100]] }] });
          }
          return Promise.resolve({ series: [{ pointlist: [[from, 300]] }] });
        }
        return Promise.resolve({ series: [] });
      },
    );

    const result = await incidentTimelineHandler(
      { service: "checkout", start_time: t0.toISOString(), duration: "2h", environment: "production" },
      ctx,
    );

    expect(result.content).toContain("error_rate");
    expect(result.content).toContain("p99_latency");
    expect(result.content).toContain("metric_shift");
  });

  it("detects log spikes when bucket count exceeds 2x average with at least 3 logs", async () => {
    const ctx = createMockContext();
    const t0 = new Date("2026-03-07T10:00:00Z");
    const spikeTime = new Date("2026-03-07T10:10:00Z");
    // Spread normal logs across multiple separate minute-buckets to keep average low
    const normalTime1 = new Date("2026-03-07T10:20:00Z");
    const normalTime2 = new Date("2026-03-07T10:30:00Z");
    const normalTime3 = new Date("2026-03-07T10:40:00Z");

    // 10 error logs in one minute bucket, 1 in each of 3 other buckets
    // avg = (10+1+1+1)/4 = 3.25, spike bucket 10 > 3.25*2=6.5 AND >= 3 → spike detected
    const spikeLogs = Array.from({ length: 10 }, () => ({
      attributes: { message: "Error: connection refused", timestamp: spikeTime.toISOString() },
    }));
    const normalLogs = [
      { attributes: { message: "Error: timeout", timestamp: normalTime1.toISOString() } },
      { attributes: { message: "Error: timeout", timestamp: normalTime2.toISOString() } },
      { attributes: { message: "Error: timeout", timestamp: normalTime3.toISOString() } },
    ];

    (ctx.provider.searchLogs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [...spikeLogs, ...normalLogs],
    });

    const result = await incidentTimelineHandler(
      { service: "api", start_time: t0.toISOString(), duration: "1h" },
      ctx,
    );

    expect(result.content).toContain("log_spike");
    expect(result.content).toContain("error logs in 1min");
  });

  it("reports log summary when logs exist but no spike threshold met", async () => {
    const ctx = createMockContext();
    const t0 = new Date("2026-03-07T10:00:00Z");

    // 2 logs spread across 2 buckets — no spike (below 3 threshold and below 2x avg)
    (ctx.provider.searchLogs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { message: "Error A", timestamp: new Date("2026-03-07T10:01:00Z").toISOString() } },
        { attributes: { message: "Error B", timestamp: new Date("2026-03-07T10:05:00Z").toISOString() } },
      ],
    });

    const result = await incidentTimelineHandler(
      { service: "api", start_time: t0.toISOString(), duration: "1h" },
      ctx,
    );

    expect(result.content).toContain("log_spike");
    expect(result.content).toContain("error log(s) in window");
  });

  it("handles incident updates with created (no modified) and without severity", async () => {
    const ctx = createMockContext();
    const t0 = new Date("2026-03-07T10:00:00Z");

    (ctx.provider.getIncidents as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          attributes: {
            title: "DB connection failure",
            created: t0.toISOString(),
            status: "investigating",
          },
        },
      ],
    });

    const result = await incidentTimelineHandler(
      { service: "db-svc", start_time: t0.toISOString(), duration: "1h" },
      ctx,
    );

    expect(result.content).toContain("DB connection failure");
    expect(result.content).toContain("investigating");
    expect(result.content).toContain("incident_update");
    // No severity label appended when severity not provided
    expect(result.content).not.toContain("(SEV");
  });

  it("auto-detects T+0 from first event when no alerts or metric shifts", async () => {
    const ctx = createMockContext();
    const deployTime = new Date(Date.now() - 20 * 60_000);

    // Only deploy events, no monitors, no metric shifts
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({
      events: [{ date_happened: Math.floor(deployTime.getTime() / 1000), text: "deploy v5", tags: [] }],
    });
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([]);

    const result = await incidentTimelineHandler(
      { service: "web", duration: "1h" },
      ctx,
    );

    // T+0 should be auto-detected from first overall event (the deploy)
    expect(result.content).toContain("T+0");
    const hints = result.hints as string[];
    expect(hints.some((h: string) => h.includes("Auto-detected incident start"))).toBe(true);
  });

  it("defaults environment to production when not specified", async () => {
    const ctx = createMockContext();
    const now = new Date();
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "mon-1", overall_state: "Alert", modified: now.toISOString() },
    ]);

    const result = await incidentTimelineHandler(
      { service: "checkout", start_time: now.toISOString(), duration: "1h" },
      ctx,
    );

    expect(result.content).toContain("production");
  });

  it("throws noDataError when events exist but all fall outside the duration window", async () => {
    const ctx = createMockContext();
    // start_time is now, but events are from 5 hours ago (outside 1h window)
    const now = new Date();
    const fiveHoursAgo = new Date(now.getTime() - 5 * 60 * 60_000);

    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({
      events: [
        { date_happened: Math.floor(fiveHoursAgo.getTime() / 1000), text: "old deploy", tags: [] },
      ],
    });
    // queryFrom/queryTo for API is [start_time, start_time+duration]
    // But the deploy event at fiveHoursAgo is outside this window
    // However, searchEvents API itself would filter by the window...
    // Actually the mock returns data regardless of the query params.
    // So allEvents has the old deploy, but after filtering by t0=now to now+1h,
    // the event at fiveHoursAgo falls outside → timelineEvents=[] → line 125

    await expect(
      incidentTimelineHandler(
        { service: "api", start_time: now.toISOString(), duration: "1h" },
        ctx,
      ),
    ).rejects.toThrow("No data found");
  });

  it("filters timeline to duration window from T+0", async () => {
    const ctx = createMockContext();
    const t0 = new Date("2026-03-07T10:00:00Z");
    // This event is 3 hours after T+0, outside a 1h window
    const tOutside = new Date("2026-03-07T13:00:00Z");

    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({
      events: [
        { date_happened: Math.floor(t0.getTime() / 1000), text: "deploy in-window", tags: [] },
        { date_happened: Math.floor(tOutside.getTime() / 1000), text: "deploy out-of-window", tags: [] },
      ],
    });

    const result = await incidentTimelineHandler(
      { service: "api", start_time: t0.toISOString(), duration: "1h" },
      ctx,
    );

    expect(result.content).toContain("deploy in-window");
    expect(result.content).not.toContain("deploy out-of-window");
  });
});
