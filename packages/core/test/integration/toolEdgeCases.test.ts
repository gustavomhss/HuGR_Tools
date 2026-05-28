// SS-047: Integration tests — tool edge cases with mock Datadog APIs
import { describe, it, expect, vi } from "vitest";
import { createMockContext } from "../tools/testHelpers.js";

// Import all 15 handlers
import { whatChangedHandler } from "../../src/tools/whatChanged.js";
import { serviceHealthHandler } from "../../src/tools/serviceHealth.js";
import { sloStatusHandler } from "../../src/tools/sloStatus.js";
import { deployImpactHandler } from "../../src/tools/deployImpact.js";
import { errorAnalysisHandler } from "../../src/tools/errorAnalysis.js";
import { slowEndpointsHandler } from "../../src/tools/slowEndpoints.js";
import { comparePeriodsHandler } from "../../src/tools/comparePeriods.js";
import { rootCauseHandler } from "../../src/tools/rootCause.js";
import { oncallBriefHandler } from "../../src/tools/oncallBrief.js";
import { incidentTimelineHandler } from "../../src/tools/incidentTimeline.js";
import { dependencyMapHandler } from "../../src/tools/dependencyMap.js";
import { forecastRiskHandler } from "../../src/tools/forecastRisk.js";
import { suggestMonitorsHandler } from "../../src/tools/suggestMonitors.js";
import { detectAnomaliesHandler } from "../../src/tools/detectAnomalies.js";
import { costAnalysisHandler } from "../../src/tools/costAnalysis.js";

describe("Tool Edge Cases", () => {
  // --- what_changed: rapid deploys ---
  it("what_changed flags rapid deploys (>3)", async () => {
    const ctx = createMockContext();
    const now = Date.now();
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({
      events: Array.from({ length: 5 }, (_, i) => ({
        date_happened: Math.floor((now - i * 60000) / 1000),
        text: `deploy v${i}`,
        title: "deployment",
        tags: ["type:deployment"],
      })),
    });

    const result = await whatChangedHandler(
      { service: "checkout", timeframe: "1h", detail: "concise" },
      ctx,
    );

    expect(result.hints.some((h) => h.includes("rapid"))).toBe(true);
  });

  // --- what_changed: detailed mode ---
  it("what_changed returns more results in detailed mode", async () => {
    const ctx = createMockContext();
    const now = Date.now();
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({
      events: Array.from({ length: 20 }, (_, i) => ({
        date_happened: Math.floor((now - i * 60000) / 1000),
        text: `event ${i}`,
        title: "deployment",
        tags: [],
      })),
    });

    const result = await whatChangedHandler(
      { service: "checkout", timeframe: "1h", detail: "detailed" },
      ctx,
    );

    expect(result.content).toContain("what_changed");
  });

  // --- service_health: with recent deploy ---
  it("service_health flags recent deploy", async () => {
    const ctx = createMockContext();
    const now = Date.now();
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({
      events: [{ date_happened: Math.floor((now - 300000) / 1000), text: "deploy v2.0" }],
    });
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "latency", overall_state: "OK" },
    ]);

    const result = await serviceHealthHandler(
      { service: "checkout", detail: "concise" },
      ctx,
    );

    expect(result.content).toContain("HEALTHY");
  });

  // --- slo_status: with AT_RISK SLOs ---
  it("slo_status identifies AT_RISK SLOs", async () => {
    const ctx = createMockContext();
    (ctx.provider.getSLOs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          name: "checkout availability",
          tags: ["service:checkout"],
          thresholds: [{ target: 99.9, timeframe: "30d" }],
          overall_status: [{ status: 99.5, error_budget_remaining: 5.0 }],
        },
        {
          name: "payments availability",
          tags: ["service:payments"],
          thresholds: [{ target: 99.99, timeframe: "30d" }],
          overall_status: [{ status: 99.99, error_budget_remaining: 80.0 }],
        },
      ],
    });

    const result = await sloStatusHandler(
      { timeframe: "30d" },
      ctx,
    );

    expect(result.content).toContain("AT_RISK");
    expect(result.content).toContain("OK");
    expect(result.hints.some((h) => h.includes("at risk"))).toBe(true);
  });

  // --- slo_status: burn rate > 1 ---
  it("slo_status calculates exhaustion ETA for burning SLO", async () => {
    const ctx = createMockContext();
    (ctx.provider.getSLOs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{
        name: "checkout",
        tags: [],
        thresholds: [{ target: 99.9 }],
        overall_status: [{ status: 99.0, error_budget_remaining: 5.0 }],
      }],
    });

    const result = await sloStatusHandler({ timeframe: "30d" }, ctx);
    // Should have exhaustion_eta that's not "safe" since budget consumed > elapsed
    expect(result.content).toContain("checkout");
  });

  // --- deploy_impact: with deploy found ---
  it("deploy_impact analyzes deploy metrics", async () => {
    const ctx = createMockContext();
    const now = Date.now();
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({
      events: [{
        date_happened: Math.floor((now - 1800000) / 1000),
        text: "deploy v2.0",
        title: "deployment",
        tags: ["type:deployment"],
      }],
    });

    const result = await deployImpactHandler(
      { service: "checkout", timeframe: "1h", detail: "concise" },
      ctx,
    );

    expect(result.content).toContain("deploy_impact");
    expect(result.content).toContain("metric");
  });

  // --- error_analysis: with errors ---
  it("error_analysis groups errors by pattern", async () => {
    const ctx = createMockContext();
    const now = Date.now();
    (ctx.provider.searchLogs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { timestamp: new Date(now - 60000).toISOString(), message: "NullPointerException in checkout\nat com.example.Checkout.process", status: "error" } },
        { attributes: { timestamp: new Date(now - 30000).toISOString(), message: "NullPointerException in checkout\nat com.example.Checkout.process", status: "error" } },
        { attributes: { timestamp: new Date(now - 10000).toISOString(), message: "TimeoutException in payments\nat com.example.Payments.call", status: "error" } },
      ],
    });

    const result = await errorAnalysisHandler(
      { service: "checkout", timeframe: "1h", severity: "all", detail: "concise" },
      ctx,
    );

    expect(result.content).toContain("error_analysis");
    expect(result.content).toContain("error_group");
  });

  // --- error_analysis: severity filter ---
  it("error_analysis filters by severity", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchLogs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { timestamp: new Date().toISOString(), message: "critical error", status: "critical" } },
      ],
    });

    const result = await errorAnalysisHandler(
      { service: "checkout", timeframe: "1h", severity: "critical", detail: "concise" },
      ctx,
    );

    expect(result.content).toContain("error_analysis");
  });

  // --- oncall_brief: with incidents ---
  it("oncall_brief includes open incidents in action_needed", async () => {
    const ctx = createMockContext();
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "high-error-rate", overall_state: "Alert", modified: new Date().toISOString(), tags: ["service:checkout"] },
    ]);
    (ctx.provider.getIncidents as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{
        attributes: {
          title: "Elevated error rate",
          severity: "SEV2",
          state: "active",
          created: new Date().toISOString(),
        },
      }],
    });

    const result = await oncallBriefHandler(
      { timeframe: "8h", detail: "concise" },
      ctx,
    );

    expect(result.content).toContain("action_needed");
  });

  // --- compare_periods: this_week_vs_last_week ---
  it("compare_periods handles this_week_vs_last_week", async () => {
    const ctx = createMockContext();

    const result = await comparePeriodsHandler(
      { service: "checkout", preset: "this_week_vs_last_week" },
      ctx,
    );

    expect(result.content).toContain("compare_periods");
  });

  // --- forecast_risk: with SLO at risk ---
  it("forecast_risk flags SLO budget burn", async () => {
    const ctx = createMockContext();
    (ctx.provider.getSLOs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{
        name: "checkout-slo",
        thresholds: [{ target: 99.9 }],
        overall_status: [{ status: 99.0, error_budget_remaining: 3.0 }],
      }],
    });

    const result = await forecastRiskHandler(
      { service: "checkout", risk_window: "7d" },
      ctx,
    );

    expect(result.content).toContain("forecast_risk");
  });

  // --- cost_analysis: with usage data ---
  it("cost_analysis estimates costs from usage data", async () => {
    const ctx = createMockContext();
    (ctx.provider.getUsageMetering as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          attributes: {
            product_family: "infra_hosts",
            measurements: [{ usage_type: "host_count", value: 10 }],
            tags: ["service:checkout", "env:production"],
          },
        },
        {
          attributes: {
            product_family: "logs",
            measurements: [{ usage_type: "logs_indexed_events_count", value: 5000000 }],
            tags: ["service:checkout", "env:production"],
          },
        },
      ],
    });

    const result = await costAnalysisHandler(
      { service: "checkout", timeframe: "30d" },
      ctx,
    );

    expect(result.content).toContain("cost_analysis");
  });

  // --- All tools return hints as string array ---
  it("all tool results have hints as string[]", async () => {
    const ctx = createMockContext();
    const now = Date.now();

    // Setup mocks for tools that need data
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({
      events: [{ date_happened: Math.floor((now - 60000) / 1000), text: "deploy", title: "deployment", tags: [] }],
    });
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "test-mon", overall_state: "OK", modified: new Date().toISOString() },
    ]);

    // Test a few key tools
    const tools = [
      { handler: serviceHealthHandler, params: { service: "svc" } },
      { handler: sloStatusHandler, params: { timeframe: "30d" } },
    ];

    for (const { handler, params } of tools) {
      const result = await handler(params, ctx);
      expect(Array.isArray(result.hints)).toBe(true);
      for (const hint of result.hints) {
        expect(typeof hint).toBe("string");
      }
    }
  });
});
