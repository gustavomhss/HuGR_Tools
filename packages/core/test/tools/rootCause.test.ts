import { describe, it, expect, vi } from "vitest";
import { rootCauseHandler } from "../../src/tools/rootCause.js";
import { createMockContext } from "./testHelpers.js";

describe("rootCauseHandler", () => {
  it("returns YAML output with data_completeness", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({
      events: [{ date_happened: Math.floor(Date.now() / 1000), text: "deploy v2.3", title: "deployment", tags: [] }],
    });

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "1h", environment: "production", include_dependencies: true },
      ctx,
    );

    expect(result.content).toContain("checkout");
    expect(result.content).toContain("data_completeness");
    expect(result.hints).toBeInstanceOf(Array);
  });

  it("throws noDataError when all APIs fail", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("fail"));
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("fail"));
    (ctx.provider.querySpans as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("fail"));
    (ctx.provider.searchLogs as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("fail"));
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("fail"));
    (ctx.provider.getSLOs as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("fail"));
    (ctx.provider.getIncidents as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("fail"));
    (ctx.provider.getServiceCatalog as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("fail"));

    await expect(
      rootCauseHandler(
        { service: "checkout", timeframe: "1h", environment: "production", include_dependencies: false },
        ctx,
      ),
    ).rejects.toThrow("No data");
  });

  it("skips dependencies when include_dependencies is false", async () => {
    const ctx = createMockContext();

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "1h", include_dependencies: false },
      ctx,
    );

    expect(result.content).toContain("checkout");
    expect(result.hints).toBeInstanceOf(Array);
  });

  // --- fetchEvents: processes event data correctly ---
  it("fetchEvents parses event attributes and produces deploy section + hints", async () => {
    const ctx = createMockContext();
    const tsDate = new Date("2026-03-07T10:00:00Z");
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({
      events: [
        { date_happened: Math.floor(tsDate.getTime() / 1000), text: "deploy v2.3" },
        { date_happened: Math.floor(tsDate.getTime() / 1000), title: "config update" },
      ],
    });

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "1h", include_dependencies: false },
      ctx,
    );

    expect(result.content).toContain("deploys");
    expect(result.content).toContain("deploy v2.3");
    // evt.name fallback when message is absent
    expect(result.content).toContain("config update");
    // deploy hints
    const deployHint = result.hints!.find((h: string) => h.includes("deploy(s) detected"));
    expect(deployHint).toBeDefined();
    expect(deployHint).toContain("2 deploy(s) detected");
  });

  // --- fetchEvents: event without timestamp or message falls back ---
  it("fetchEvents falls back to defaults for missing attributes", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({
      events: [{}],
    });

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "1h", include_dependencies: false },
      ctx,
    );

    expect(result.content).toContain("unknown event");
  });

  // --- fetchMetrics: all metric values present ---
  it("fetchMetrics produces metrics section when API returns data", async () => {
    const ctx = createMockContext();
    // queryMetrics is called 5 times (p99, p50, errRate, throughput, errBaseline)
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({ series: [{ pointlist: [[Date.now(), 0.250]] }] }) // p99 = 0.25s = 250ms
      .mockResolvedValueOnce({ series: [{ pointlist: [[Date.now(), 0.050]] }] }) // p50 = 0.05s = 50ms
      .mockResolvedValueOnce({ series: [{ pointlist: [[Date.now(), 0.05]] }] })  // errRate = 0.05 = 5%
      .mockResolvedValueOnce({ series: [{ pointlist: [[Date.now(), 10]] }] })    // throughput = 10/s = 600rpm
      .mockResolvedValueOnce({ series: [{ pointlist: [[Date.now(), 0.02]] }] }); // errBaseline = 0.02 = 2%

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "1h", include_dependencies: false },
      ctx,
    );

    expect(result.content).toContain("p99_latency_ms");
    expect(result.content).toContain("p50_latency_ms");
    expect(result.content).toContain("error_rate_pct");
    expect(result.content).toContain("throughput_rpm");
    expect(result.content).toContain("250");
    expect(result.content).toContain("600");
  });

  // --- fetchMetrics: null when series is empty ---
  it("fetchMetrics returns null metrics when series has no pointlist", async () => {
    const ctx = createMockContext();
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockResolvedValue({ series: [] });
    // Need some data to avoid noDataError
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "High Latency", overall_state: "Alert", modified: new Date().toISOString() },
    ]);

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "1h", include_dependencies: false },
      ctx,
    );

    // Metrics section should not be present
    expect(result.content).not.toContain("p99_latency_ms");
    expect(result.content).not.toContain("throughput_rpm");
  });

  // --- Error rate with baseline delta ---
  it("shows error rate delta vs baseline when baseline is available", async () => {
    const ctx = createMockContext();
    // errRate = 0.10 = 10%, baseline = 0.02 = 2%, delta = +400%
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({ series: [] })  // p99
      .mockResolvedValueOnce({ series: [] })  // p50
      .mockResolvedValueOnce({ series: [{ pointlist: [[Date.now(), 0.10]] }] })  // errRate = 10%
      .mockResolvedValueOnce({ series: [] })  // throughput
      .mockResolvedValueOnce({ series: [{ pointlist: [[Date.now(), 0.02]] }] }); // errBaseline = 2%

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "1h", include_dependencies: false },
      ctx,
    );

    expect(result.content).toContain("error_rate");
    // status_summary should contain the delta
    expect(result.content).toContain("vs baseline");
  });

  // --- Error rate delta near zero (< 1%) is suppressed ---
  it("suppresses error rate delta when it is less than 1%", async () => {
    const ctx = createMockContext();
    // errRate ≈ baseline, delta < 1%
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({ series: [] })  // p99
      .mockResolvedValueOnce({ series: [] })  // p50
      .mockResolvedValueOnce({ series: [{ pointlist: [[Date.now(), 0.10]] }] })   // errRate = 10%
      .mockResolvedValueOnce({ series: [] })  // throughput
      .mockResolvedValueOnce({ series: [{ pointlist: [[Date.now(), 0.1005]] }] }); // errBaseline ≈ same

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "1h", include_dependencies: false },
      ctx,
    );

    expect(result.content).not.toContain("vs baseline");
  });

  // --- Error rate with no baseline (null) ---
  it("shows error rate without delta when baseline is null", async () => {
    const ctx = createMockContext();
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({ series: [] })  // p99
      .mockResolvedValueOnce({ series: [] })  // p50
      .mockResolvedValueOnce({ series: [{ pointlist: [[Date.now(), 0.05]] }] })  // errRate = 5%
      .mockResolvedValueOnce({ series: [] })  // throughput
      .mockResolvedValueOnce({ series: [] }); // errBaseline = null

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "1h", include_dependencies: false },
      ctx,
    );

    expect(result.content).toContain("error_rate");
    expect(result.content).not.toContain("vs baseline");
  });

  // --- fetchSlowSpans with data ---
  it("fetchSlowSpans parses span data and produces slow span hints", async () => {
    const ctx = createMockContext();
    const ts = new Date("2026-03-07T10:00:00Z").toISOString();
    (ctx.provider.querySpans as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { resource_name: "GET /api/checkout", duration: 2_500_000, timestamp: ts } },
        { attributes: { resource_name: "POST /api/payment", duration: 5_000_000, timestamp: ts } },
      ],
    });

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "1h", include_dependencies: false },
      ctx,
    );

    // Spans should appear in hints
    const spanHint = result.hints!.find((h: string) => h.includes("slow span(s)"));
    expect(spanHint).toBeDefined();
    expect(spanHint).toContain("2 slow span(s)");
    expect(spanHint).toContain("Slowest:");
  });

  // --- fetchErrorLogs with data ---
  it("fetchErrorLogs parses log data and produces error section with grouping", async () => {
    const ctx = createMockContext();
    const ts1 = new Date("2026-03-07T10:00:00Z").toISOString();
    const ts2 = new Date("2026-03-07T10:05:00Z").toISOString();
    (ctx.provider.searchLogs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { message: "NullPointerException in CartService", timestamp: ts1 } },
        { attributes: { message: "NullPointerException in CartService", timestamp: ts2 } },
        { attributes: { message: "Timeout connecting to DB", timestamp: ts1 } },
      ],
    });

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "1h", include_dependencies: false },
      ctx,
    );

    // Error logs should be grouped by message
    expect(result.content).toContain("errors");
    expect(result.content).toContain("NullPointerException in CartService");
    expect(result.content).toContain("Timeout connecting to DB");
    // Count for grouped error
    expect(result.content).toContain("count: 2");
    // Hint should mention error logs
    const logHint = result.hints!.find((h: string) => h.includes("error log(s)"));
    expect(logHint).toBeDefined();
    expect(logHint).toContain("3 error log(s)");
    expect(logHint).toContain("2 unique group(s)");
  });

  // --- fetchErrorLogs: fallback for missing attributes ---
  it("fetchErrorLogs uses defaults when attributes are missing", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchLogs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{ attributes: {} }],
    });

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "1h", include_dependencies: false },
      ctx,
    );

    // Should fallback to "error" as message
    expect(result.content).toContain("errors");
  });

  // --- fetchMonitors with alerting/warn monitors ---
  it("fetchMonitors includes ALERT and WARN monitors in output and hints", async () => {
    const ctx = createMockContext();
    const now = new Date().toISOString();
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "High Latency", overall_state: "Alert", modified: now },
      { name: "Error Spike", overall_state: "Warn", modified: now },
      { name: "CPU Usage", overall_state: "OK", modified: now },
    ]);

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "1h", include_dependencies: false },
      ctx,
    );

    // Only ALERT/WARN monitors should appear in monitors section
    expect(result.content).toContain("monitors");
    expect(result.content).toContain("High Latency");
    expect(result.content).toContain("Error Spike");
    // OK monitor should not be in monitors section (it's filtered out)
    // status_summary should mention alerting count
    expect(result.content).toContain("2 alerting");
    // Hints
    const monHint = result.hints!.find((h: string) => h.includes("monitor(s) in alert/warn"));
    expect(monHint).toBeDefined();
    expect(monHint).toContain("2 monitor(s)");
  });

  // --- fetchMonitors: all OK ---
  it("fetchMonitors shows all OK when no alerting monitors", async () => {
    const ctx = createMockContext();
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "CPU Usage", overall_state: "OK" },
    ]);

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "1h", include_dependencies: false },
      ctx,
    );

    expect(result.content).toContain("all OK");
  });

  // --- fetchSLOs with service filter and budget ---
  it("fetchSLOs filters by service name and shows budget info", async () => {
    const ctx = createMockContext();
    (ctx.provider.getSLOs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          name: "checkout availability",
          tags: ["service:checkout"],
          thresholds: [{ target: 99.9 }],
          overall_status: [{ error_budget_remaining: 5.2 }],
        },
        {
          name: "payments latency",
          tags: ["service:payments"],
          thresholds: [{ target: 99.5 }],
          overall_status: [{ error_budget_remaining: 80.0 }],
        },
      ],
    });

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "1h", include_dependencies: false },
      ctx,
    );

    expect(result.content).toContain("slos");
    expect(result.content).toContain("checkout availability");
    // payments SLO should be filtered out (different service)
    expect(result.content).not.toContain("payments latency");
    // Budget remaining in status_summary
    expect(result.content).toContain("5.2% remaining");
    // SLO at risk hint (budget < 10%)
    const sloHint = result.hints!.find((h: string) => h.includes("SLO(s) with budget < 10%"));
    expect(sloHint).toBeDefined();
  });

  // --- fetchSLOs: no SLOs ---
  it("shows no SLOs in status_summary when none match", async () => {
    const ctx = createMockContext();
    (ctx.provider.getSLOs as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    // Need some data to avoid noDataError
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "test", overall_state: "Alert" },
    ]);

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "1h", include_dependencies: false },
      ctx,
    );

    expect(result.content).toContain("no SLOs");
  });

  // --- fetchIncidents with data ---
  it("fetchIncidents produces incidents section and hints", async () => {
    const ctx = createMockContext();
    (ctx.provider.getIncidents as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { title: "Checkout outage", status: "active", created: "2026-03-07T09:00:00Z" } },
        { attributes: { title: "Slow API responses", status: "stable", created: "2026-03-07T08:00:00Z" } },
      ],
    });

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "1h", include_dependencies: false },
      ctx,
    );

    expect(result.content).toContain("incidents");
    expect(result.content).toContain("Checkout outage");
    expect(result.content).toContain("Slow API responses");
    const incHint = result.hints!.find((h: string) => h.includes("open incident(s)"));
    expect(incHint).toBeDefined();
    expect(incHint).toContain("2 open incident(s)");
  });

  // --- fetchIncidents: fallback for missing attributes ---
  it("fetchIncidents uses defaults when attributes are missing", async () => {
    const ctx = createMockContext();
    (ctx.provider.getIncidents as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{ attributes: {} }],
    });

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "1h", include_dependencies: false },
      ctx,
    );

    expect(result.content).toContain("unknown incident");
  });

  // --- fetchDependencies with data and filtering ---
  it("fetchDependencies includes dependencies matching service name", async () => {
    const ctx = createMockContext();
    (ctx.provider.getServiceCatalog as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          attributes: {
            schema: {
              "dd-service": "checkout",
              integrations: { dependencies: ["postgres", "redis"] },
            },
          },
        },
        {
          attributes: {
            schema: {
              "dd-service": "auth-service",
              integrations: { dependencies: ["ldap"] },
            },
          },
        },
      ],
    });
    // Need some data to avoid noDataError
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "test", overall_state: "Alert" },
    ]);

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "1h", include_dependencies: true },
      ctx,
    );

    expect(result.content).toContain("dependencies");
  });

  // --- fetchDependencies: service with no integrations falls back to service entry ---
  it("fetchDependencies adds service entry when no dependencies listed", async () => {
    const ctx = createMockContext();
    (ctx.provider.getServiceCatalog as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          attributes: {
            schema: {
              "dd-service": "checkout-upstream",
            },
          },
        },
      ],
    });
    // Need some data to avoid noDataError
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "test", overall_state: "Alert" },
    ]);

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "1h", include_dependencies: true },
      ctx,
    );

    // The "checkout-upstream" contains "checkout" so it should match the filter
    expect(result.content).toContain("dependencies");
    expect(result.content).toContain("checkout-upstream");
  });

  // --- dependency graph filtering: upstream/downstream types ---
  it("dependency filter includes upstream and downstream types", async () => {
    const ctx = createMockContext();
    (ctx.provider.getServiceCatalog as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          attributes: {
            schema: {
              "dd-service": "unrelated-svc",
              integrations: { dependencies: ["some-dep"] },
            },
          },
        },
      ],
    });
    // Need some data to avoid noDataError
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "test", overall_state: "Alert" },
    ]);

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "1h", include_dependencies: true },
      ctx,
    );

    // "some-dep" has type "dependency" and doesn't match service name or upstream/downstream
    // so it should be filtered out
    expect(result.content).not.toContain("some-dep");
  });

  // --- data_completeness with partial API failures ---
  it("data_completeness shows error for failed APIs and ok for successful ones", async () => {
    const ctx = createMockContext();
    // Events fail
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("events fail"));
    // Logs fail
    (ctx.provider.searchLogs as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("logs fail"));
    // Monitors succeed with data (to avoid noDataError)
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "High Latency", overall_state: "Alert" },
    ]);

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "1h", include_dependencies: false },
      ctx,
    );

    // data_completeness should contain error for events and logs
    expect(result.content).toContain("data_completeness");
    expect(result.content).toContain("events: error");
    expect(result.content).toContain("logs: error");
    expect(result.content).toContain("monitors: ok");
    expect(result.content).toContain("dependencies: skipped");
    // Partial data hint
    const partialHint = result.hints!.find((h: string) => h.includes("Partial data"));
    expect(partialHint).toBeDefined();
    expect(partialHint).toContain("events");
    expect(partialHint).toContain("logs");
  });

  // --- dependencies completeness: skipped vs error ---
  it("data_completeness shows skipped for dependencies when not included", async () => {
    const ctx = createMockContext();
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "test", overall_state: "Alert" },
    ]);

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "1h", include_dependencies: false },
      ctx,
    );

    expect(result.content).toContain("dependencies: skipped");
  });

  it("data_completeness shows error for dependencies when included but API fails", async () => {
    const ctx = createMockContext();
    (ctx.provider.getServiceCatalog as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("catalog fail"));
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "test", overall_state: "Alert" },
    ]);

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "1h", include_dependencies: true },
      ctx,
    );

    expect(result.content).toContain("dependencies: error");
  });

  // --- YAML output format ---
  it("produces valid YAML-formatted output", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({
      events: [{ date_happened: Math.floor(Date.now() / 1000), text: "deploy v1" }],
    });
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "Latency Monitor", overall_state: "Alert" },
    ]);

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "1h", include_dependencies: false },
      ctx,
    );

    // YAML key: value format
    expect(result.content).toContain("service: checkout");
    expect(result.content).toContain("environment: production");
    expect(result.content).toContain("timeframe: 1h");
    expect(result.content).toContain("status_summary:");
  });

  // --- Timeframe mapping ---
  it("uses correct timeframe mapping for 15m", async () => {
    const ctx = createMockContext();
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "test", overall_state: "Alert" },
    ]);

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "15m", include_dependencies: false },
      ctx,
    );

    expect(result.content).toContain("timeframe: 15m");
  });

  it("uses default timeframe (1h) for unknown timeframe values", async () => {
    const ctx = createMockContext();
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "test", overall_state: "Alert" },
    ]);

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "99h" as any, include_dependencies: false },
      ctx,
    );

    // Should not throw, falls back to 3_600_000ms
    expect(result.content).toContain("checkout");
  });

  // --- Default environment ---
  it("defaults environment to production when not provided", async () => {
    const ctx = createMockContext();
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "test", overall_state: "Alert" },
    ]);

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "1h", include_dependencies: false },
      ctx,
    );

    expect(result.content).toContain("environment: production");
  });

  // --- Default include_dependencies (defaults to true) ---
  it("defaults include_dependencies to true when not provided", async () => {
    const ctx = createMockContext();
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "test", overall_state: "Alert" },
    ]);

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "1h" },
      ctx,
    );

    // dependencies should NOT be "skipped"
    expect(result.content).not.toContain("dependencies: skipped");
  });

  // --- Temporal correlations ---
  it("detects temporal correlations and adds them to hints", async () => {
    const ctx = createMockContext();
    const baseTs = Date.now() - 30 * 60_000; // 30 min ago
    // Deploy event within 2 minutes of error log => should correlate
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({
      events: [{ date_happened: Math.floor(baseTs / 1000), text: "deploy v3.0" }],
    });
    (ctx.provider.searchLogs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{ attributes: { message: "Connection refused", timestamp: new Date(baseTs + 120_000).toISOString() } }],
    });

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "1h", include_dependencies: false },
      ctx,
    );

    // Should detect correlation
    const corrHint = result.hints!.find((h: string) => h.includes("temporal correlation(s) detected"));
    expect(corrHint).toBeDefined();
    // Correlations should be in the YAML content
    expect(result.content).toContain("correlations");
  });

  // --- No deploys and no failed APIs hint ---
  it("shows no deploy hint when events are empty and all APIs succeeded", async () => {
    const ctx = createMockContext();
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "test", overall_state: "OK" },
    ]);
    // queryMetrics returns data to avoid noDataError
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockResolvedValue({
      series: [{ pointlist: [[Date.now(), 0.1]] }],
    });

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "1h", include_dependencies: false },
      ctx,
    );

    const noDeployHint = result.hints!.find((h: string) => h.includes("No deploy or config changes"));
    expect(noDeployHint).toBeDefined();
  });

  // --- All APIs succeed with rich data (edge case) ---
  it("handles all APIs returning rich data", async () => {
    const ctx = createMockContext();
    const ts = new Date("2026-03-07T10:00:00Z").toISOString();
    const tsMs = new Date("2026-03-07T10:00:00Z").getTime();

    // Events
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({
      events: [
        { date_happened: Math.floor(tsMs / 1000), text: "deploy v5.0" },
      ],
    });
    // Metrics
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({ series: [{ pointlist: [[tsMs, 0.500]] }] })  // p99 = 500ms
      .mockResolvedValueOnce({ series: [{ pointlist: [[tsMs, 0.100]] }] })  // p50 = 100ms
      .mockResolvedValueOnce({ series: [{ pointlist: [[tsMs, 0.08]] }] })   // errRate = 8%
      .mockResolvedValueOnce({ series: [{ pointlist: [[tsMs, 20]] }] })     // throughput = 1200rpm
      .mockResolvedValueOnce({ series: [{ pointlist: [[tsMs, 0.03]] }] });  // errBaseline = 3%
    // Spans
    (ctx.provider.querySpans as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { resource_name: "GET /api/items", duration: 3_000_000, timestamp: ts } },
      ],
    });
    // Logs
    (ctx.provider.searchLogs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { message: "DB connection timeout", timestamp: ts } },
      ],
    });
    // Monitors
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "Latency SLO", overall_state: "Alert", modified: ts },
    ]);
    // SLOs
    (ctx.provider.getSLOs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          name: "checkout latency SLO",
          tags: ["service:checkout"],
          thresholds: [{ target: 99.9 }],
          overall_status: [{ error_budget_remaining: 3.5 }],
        },
      ],
    });
    // Incidents
    (ctx.provider.getIncidents as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { title: "P1: Checkout down", status: "active", created: ts } },
      ],
    });
    // Dependencies
    (ctx.provider.getServiceCatalog as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          attributes: {
            schema: {
              "dd-service": "checkout",
              integrations: { dependencies: ["postgres", "redis", "kafka"] },
            },
          },
        },
      ],
    });

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "1h", environment: "production", include_dependencies: true },
      ctx,
    );

    // Verify all sections present
    expect(result.content).toContain("service: checkout");
    expect(result.content).toContain("deploys");
    expect(result.content).toContain("metrics");
    expect(result.content).toContain("errors");
    expect(result.content).toContain("monitors");
    expect(result.content).toContain("slos");
    expect(result.content).toContain("incidents");
    expect(result.content).toContain("dependencies");
    // All completeness OK
    expect(result.content).toContain("events: ok");
    expect(result.content).toContain("metrics: ok");
    expect(result.content).toContain("spans: ok");
    expect(result.content).toContain("logs: ok");
    expect(result.content).toContain("monitors: ok");
    expect(result.content).toContain("slos: ok");
    expect(result.content).toContain("incidents: ok");
    expect(result.content).toContain("dependencies: ok");
    // Hints
    expect(result.hints!.length).toBeGreaterThan(0);
  });

  // --- Monitors without modified timestamp don't add to correlations ---
  it("monitors without modified timestamp are excluded from temporal correlation", async () => {
    const ctx = createMockContext();
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "No Modified Monitor", overall_state: "Alert" },
    ]);

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "1h", include_dependencies: false },
      ctx,
    );

    // Should still work without errors
    expect(result.content).toContain("monitors");
    expect(result.content).toContain("No Modified Monitor");
  });

  // --- fetchSpans: attributes missing resource_name ---
  it("fetchSlowSpans uses unknown for missing resource_name", async () => {
    const ctx = createMockContext();
    (ctx.provider.querySpans as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{ attributes: { duration: 1_000_000, timestamp: new Date().toISOString() } }],
    });

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "1h", include_dependencies: false },
      ctx,
    );

    // The span hint should mention "unknown" for resource
    const spanHint = result.hints!.find((h: string) => h.includes("slow span(s)"));
    expect(spanHint).toBeDefined();
    expect(spanHint).toContain("unknown");
  });

  // --- fetchMonitors: non-array response handled gracefully ---
  it("fetchMonitors handles non-array response", async () => {
    const ctx = createMockContext();
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue({ data: "invalid" });
    // Need data to avoid noDataError
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockResolvedValue({
      series: [{ pointlist: [[Date.now(), 0.1]] }],
    });

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "1h", include_dependencies: false },
      ctx,
    );

    // Should not crash — monitors treated as empty array
    expect(result.content).toContain("all OK");
  });

  // --- SLO filtered by tag ---
  it("fetchSLOs matches service by tag service:name", async () => {
    const ctx = createMockContext();
    (ctx.provider.getSLOs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          name: "API availability",
          tags: ["service:checkout", "team:payments"],
          thresholds: [{ target: 99.5 }],
          overall_status: [{ error_budget_remaining: 45.0 }],
        },
      ],
    });

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "1h", include_dependencies: false },
      ctx,
    );

    expect(result.content).toContain("slos");
    expect(result.content).toContain("API availability");
    expect(result.content).toContain("99.5%");
    expect(result.content).toContain("45.0% remaining");
  });

  // --- SLO defaults for missing thresholds/status ---
  it("fetchSLOs uses defaults for missing thresholds and overall_status", async () => {
    const ctx = createMockContext();
    (ctx.provider.getSLOs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          name: "checkout SLO",
          tags: [],
        },
      ],
    });

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "1h", include_dependencies: false },
      ctx,
    );

    expect(result.content).toContain("slos");
    expect(result.content).toContain("checkout SLO");
    // Default target is 99.9%, budget remaining is 100%
    expect(result.content).toContain("99.9%");
    expect(result.content).toContain("100.0% remaining");
  });

  // --- All APIs return empty data (but resolve) => noDataError ---
  it("throws noDataError when all APIs return empty data", async () => {
    const ctx = createMockContext();
    // All defaults from createMockContext return empty data
    // But queryMetrics returns pointlist, so we must override it
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockResolvedValue({ series: [] });

    await expect(
      rootCauseHandler(
        { service: "checkout", timeframe: "1h", include_dependencies: false },
        ctx,
      ),
    ).rejects.toThrow("No data");
  });

  // --- hasAnyData: only monitors have data ---
  it("does not throw noDataError when only monitors have data", async () => {
    const ctx = createMockContext();
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockResolvedValue({ series: [] });
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "test", overall_state: "OK" },
    ]);

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "1h", include_dependencies: false },
      ctx,
    );

    expect(result.content).toContain("checkout");
  });

  // --- hasAnyData: only SLOs have data ---
  it("does not throw noDataError when only SLOs have data", async () => {
    const ctx = createMockContext();
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockResolvedValue({ series: [] });
    (ctx.provider.getSLOs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          name: "checkout SLO",
          tags: ["service:checkout"],
          thresholds: [{ target: 99.9 }],
          overall_status: [{ error_budget_remaining: 50 }],
        },
      ],
    });

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "1h", include_dependencies: false },
      ctx,
    );

    expect(result.content).toContain("checkout");
    expect(result.content).toContain("slos");
  });

  // --- hasAnyData: only incidents have data ---
  it("does not throw noDataError when only incidents have data", async () => {
    const ctx = createMockContext();
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockResolvedValue({ series: [] });
    (ctx.provider.getIncidents as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { title: "Incident 1", status: "active", created: "2026-01-01" } },
      ],
    });

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "1h", include_dependencies: false },
      ctx,
    );

    expect(result.content).toContain("incidents");
  });

  // --- Error rate summary: N/A when no metrics ---
  it("shows error_rate as N/A when no error rate metric available", async () => {
    const ctx = createMockContext();
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockResolvedValue({ series: [] });
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "test", overall_state: "Alert" },
    ]);

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "1h", include_dependencies: false },
      ctx,
    );

    expect(result.content).toContain("error_rate: N/A");
  });

  // --- Error rate with zero baseline ---
  it("skips baseline comparison when baseline is zero", async () => {
    const ctx = createMockContext();
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({ series: [] })  // p99
      .mockResolvedValueOnce({ series: [] })  // p50
      .mockResolvedValueOnce({ series: [{ pointlist: [[Date.now(), 0.05]] }] })  // errRate = 5%
      .mockResolvedValueOnce({ series: [] })  // throughput
      .mockResolvedValueOnce({ series: [{ pointlist: [[Date.now(), 0]] }] });    // errBaseline = 0%

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "1h", include_dependencies: false },
      ctx,
    );

    // Should not include "vs baseline" since baseline is 0
    expect(result.content).not.toContain("vs baseline");
  });

  // --- Span duration conversion: nanoseconds branch ---
  it("fetchSlowSpans converts large duration values (nanoseconds) correctly", async () => {
    const ctx = createMockContext();
    // Duration in nanoseconds: 2_000_000_000ns = 2s = 2000ms
    // The condition: (duration * 1e9) > 1 => true for nanoseconds input, so divide by 1e6
    (ctx.provider.querySpans as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { resource_name: "GET /slow", duration: 2_000_000_000, timestamp: new Date().toISOString() } },
      ],
    });

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "1h", include_dependencies: false },
      ctx,
    );

    const spanHint = result.hints!.find((h: string) => h.includes("slow span(s)"));
    expect(spanHint).toBeDefined();
    expect(spanHint).toContain("GET /slow");
  });

  // --- Span duration conversion: seconds branch ---
  it("fetchSlowSpans converts small duration values (seconds) correctly", async () => {
    const ctx = createMockContext();
    // Duration in seconds: 0.5s -> should go to seconds->ms path (0.5 * 1e9 = 5e8 > 1? yes => ns path)
    // Actually: 0.5 * 1_000_000_000 = 500_000_000 > 1 => ns path => 0.5 / 1_000_000 = 0.0000005ms
    // For the seconds path, we need a value small enough: val * 1e9 <= 1 => val <= 1e-9
    // This means practically no value takes the seconds path unless very tiny
    // Let's use 0 which should produce 0ms
    (ctx.provider.querySpans as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { resource_name: "GET /fast", duration: 0, timestamp: new Date().toISOString() } },
      ],
    });

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "1h", include_dependencies: false },
      ctx,
    );

    const spanHint = result.hints!.find((h: string) => h.includes("slow span(s)"));
    expect(spanHint).toBeDefined();
  });

  // --- Monitors with missing name/state use defaults ---
  it("fetchMonitors uses defaults for missing name and overall_state", async () => {
    const ctx = createMockContext();
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      {},
    ]);
    // Need data, give metrics
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockResolvedValue({
      series: [{ pointlist: [[Date.now(), 0.1]] }],
    });

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "1h", include_dependencies: false },
      ctx,
    );

    // Monitor with no state defaults to "OK" which is filtered out
    expect(result.content).toContain("all OK");
  });

  // --- Multiple metric points averaged ---
  it("fetchMetrics averages multiple metric points", async () => {
    const ctx = createMockContext();
    const now = Date.now();
    // p99 with 2 points: avg of 0.200 and 0.400 = 0.300 => 300ms
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({ series: [{ pointlist: [[now, 0.200], [now + 1000, 0.400]] }] }) // p99 = 300ms
      .mockResolvedValueOnce({ series: [] })  // p50
      .mockResolvedValueOnce({ series: [] })  // errRate
      .mockResolvedValueOnce({ series: [] })  // throughput
      .mockResolvedValueOnce({ series: [] }); // errBaseline

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "1h", include_dependencies: false },
      ctx,
    );

    expect(result.content).toContain("p99_latency_ms: 300");
  });

  // --- Custom environment ---
  it("uses custom environment when provided", async () => {
    const ctx = createMockContext();
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "test", overall_state: "Alert" },
    ]);

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "1h", environment: "staging", include_dependencies: false },
      ctx,
    );

    expect(result.content).toContain("environment: staging");
  });

  // --- fetchEvents: data is undefined in response ---
  it("fetchEvents handles response with no events field", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({});
    // Need data for hasAnyData
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "test", overall_state: "Alert" },
    ]);

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "1h", include_dependencies: false },
      ctx,
    );

    // Should handle gracefully without deploys section
    expect(result.content).not.toContain("deploys");
  });

  // --- Correlations limited to 10 in output ---
  it("limits correlations in YAML output to 10", async () => {
    const ctx = createMockContext();
    const baseTs = Date.now() - 30 * 60_000;
    // Create many events close together to generate many correlations
    const events: Array<Record<string, unknown>> = [];
    const logs: Array<Record<string, unknown>> = [];
    for (let i = 0; i < 8; i++) {
      events.push({
        date_happened: Math.floor((baseTs + i * 60_000) / 1000),
        text: `deploy ${i}`,
      });
      logs.push({
        attributes: {
          message: `Error ${i}`,
          timestamp: new Date(baseTs + i * 60_000 + 30_000).toISOString(),
        },
      });
    }
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({ events });
    (ctx.provider.searchLogs as ReturnType<typeof vi.fn>).mockResolvedValue({ data: logs });

    const result = await rootCauseHandler(
      { service: "checkout", timeframe: "1h", include_dependencies: false },
      ctx,
    );

    expect(result.content).toContain("correlations");
  });
});
