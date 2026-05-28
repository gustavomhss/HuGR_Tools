import { describe, it, expect, vi } from "vitest";
import { oncallBriefHandler } from "../../src/tools/oncallBrief.js";
import { createMockContext } from "./testHelpers.js";

describe("oncallBriefHandler", () => {
  it("returns YAML briefing with period and environment", async () => {
    const ctx = createMockContext();
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "checkout-latency", overall_state: "Alert", modified: new Date().toISOString(), tags: ["service:checkout"] },
    ]);

    const result = await oncallBriefHandler(
      { timeframe: "8h", environment: "production", detail: "concise" },
      ctx,
    );

    expect(result.content).toContain("period");
    expect(result.content).toContain("8h");
    expect(result.hints).toBeInstanceOf(Array);
  });

  it("filters by team when team param provided", async () => {
    const ctx = createMockContext();
    (ctx.provider.getServiceCatalog as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { schema: { "dd-service": "checkout", team: "payments" } } },
        { attributes: { schema: { "dd-service": "auth", team: "platform" } } },
      ],
    });

    const result = await oncallBriefHandler(
      { timeframe: "8h", team: "payments", detail: "concise" },
      ctx,
    );

    expect(result.content).toContain("payments");
    expect(result.hints).toBeInstanceOf(Array);
  });

  it("handles empty data gracefully", async () => {
    const ctx = createMockContext();

    const result = await oncallBriefHandler(
      { timeframe: "8h", detail: "concise" },
      ctx,
    );

    expect(result.content).toContain("period");
    expect(result.content).toContain("alerts_summary");
    expect(result.hints).toBeInstanceOf(Array);
  });

  it("categorizes monitors into CRITICAL and WARNING with multiple services", async () => {
    const ctx = createMockContext();
    const now = new Date().toISOString();

    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "checkout-error-rate", overall_state: "Alert", modified: now, tags: ["service:checkout"] },
      { name: "checkout-latency", overall_state: "Critical", modified: now, tags: ["service:checkout"] },
      { name: "auth-cpu", overall_state: "Warn", modified: now, tags: ["service:auth"] },
      { name: "payments-disk", overall_state: "Warning", modified: now, tags: ["service:payments"] },
      { name: "healthy-monitor", overall_state: "OK", modified: now, tags: ["service:web"] },
    ]);

    const result = await oncallBriefHandler(
      { timeframe: "8h", environment: "production", detail: "concise" },
      ctx,
    );

    // 2 critical (Alert + Critical), 2 warning (Warn + Warning)
    expect(result.content).toContain("critical: 2");
    expect(result.content).toContain("warning: 2");

    // Monitors listed in output
    expect(result.content).toContain("checkout-error-rate");
    expect(result.content).toContain("checkout-latency");
    expect(result.content).toContain("auth-cpu");
    expect(result.content).toContain("payments-disk");
    // OK monitor should not appear
    expect(result.content).not.toContain("healthy-monitor");

    // Action needed section
    expect(result.content).toContain("2 CRITICAL monitor(s) require attention");
    expect(result.content).toContain("2 WARNING monitor(s) active");
  });

  it("action_needed shows no items message when everything is healthy", async () => {
    const ctx = createMockContext();

    // All APIs return empty/healthy data
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "healthy", overall_state: "OK", tags: [] },
    ]);
    (ctx.provider.getSLOs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{ name: "api-avail", overall_status: [{ error_budget_remaining: 85 }], thresholds: [{ target: 99.9 }], tags: [] }],
    });
    (ctx.provider.getIncidents as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    const result = await oncallBriefHandler(
      { timeframe: "4h", detail: "concise" },
      ctx,
    );

    expect(result.content).toContain("No items require immediate attention");
    expect(result.content).toContain("critical: 0");
    expect(result.content).toContain("warning: 0");
  });

  it("action_needed aggregates critical monitors, warning monitors, at-risk SLOs, and incidents", async () => {
    const ctx = createMockContext();
    const now = new Date().toISOString();

    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "alert-1", overall_state: "Alert", modified: now, tags: ["service:svc-a"] },
      { name: "warn-1", overall_state: "Warn", modified: now, tags: ["service:svc-b"] },
    ]);
    (ctx.provider.getSLOs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { name: "svc-a availability", overall_status: [{ error_budget_remaining: 3.5 }], thresholds: [{ target: 99.9 }], tags: ["service:svc-a"] },
      ],
    });
    (ctx.provider.getIncidents as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { title: "Major outage", severity: "SEV-1" } },
        { attributes: { title: "Minor issue", fields: { severity: { value: "SEV-3" } } } },
      ],
    });

    const result = await oncallBriefHandler(
      { timeframe: "8h", detail: "concise" },
      ctx,
    );

    expect(result.content).toContain("1 CRITICAL monitor(s) require attention");
    expect(result.content).toContain("1 WARNING monitor(s) active");
    expect(result.content).toContain("1 SLO(s) at risk of budget exhaustion");
    expect(result.content).toContain("2 open incident(s)");
  });

  it("filters monitors, SLOs, and deploys by team via service catalog", async () => {
    const ctx = createMockContext();
    const now = new Date().toISOString();

    (ctx.provider.getServiceCatalog as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { schema: { "dd-service": "checkout", team: "payments", tags: [] } } },
        { attributes: { schema: { "dd-service": "inventory", team: "platform", tags: [] } } },
      ],
    });
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "checkout-alert", overall_state: "Alert", modified: now, tags: ["service:checkout"] },
      { name: "inventory-alert", overall_state: "Alert", modified: now, tags: ["service:inventory"] },
    ]);
    (ctx.provider.getSLOs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { name: "checkout availability", overall_status: [{ error_budget_remaining: 5 }], thresholds: [{ target: 99.9 }], tags: ["service:checkout"] },
        { name: "inventory availability", overall_status: [{ error_budget_remaining: 2 }], thresholds: [{ target: 99.9 }], tags: ["service:inventory"] },
      ],
    });
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({
      events: [
        { date_happened: Math.floor(new Date(now).getTime() / 1000), text: "deploy checkout", tags: ["service:checkout"] },
        { date_happened: Math.floor(new Date(now).getTime() / 1000), text: "deploy inventory", tags: ["service:inventory"] },
      ],
    });

    const result = await oncallBriefHandler(
      { timeframe: "8h", team: "payments", detail: "concise" },
      ctx,
    );

    // Should include checkout (payments team) but not inventory (platform team)
    expect(result.content).toContain("checkout-alert");
    expect(result.content).not.toContain("inventory-alert");
    expect(result.content).toContain("deploy checkout");
    expect(result.content).not.toContain("deploy inventory");

    const hints = result.hints as string[];
    expect(hints.some((h: string) => h.includes('Filtered to 1 service(s) owned by team "payments"'))).toBe(true);
  });

  it("filters by team using service catalog tag when team field is empty", async () => {
    const ctx = createMockContext();
    const now = new Date().toISOString();

    (ctx.provider.getServiceCatalog as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { schema: { "dd-service": "api-gateway", tags: ["team:infra", "env:production"] } } },
        { attributes: { schema: { "dd-service": "web-app", team: "frontend", tags: [] } } },
      ],
    });
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "api-gw-latency", overall_state: "Alert", modified: now, tags: ["service:api-gateway"] },
      { name: "web-app-errors", overall_state: "Alert", modified: now, tags: ["service:web-app"] },
    ]);

    const result = await oncallBriefHandler(
      { timeframe: "8h", team: "infra", detail: "concise" },
      ctx,
    );

    expect(result.content).toContain("api-gw-latency");
    expect(result.content).not.toContain("web-app-errors");
  });

  it("includes SLO data with at_risk and healthy counts and budget details", async () => {
    const ctx = createMockContext();

    (ctx.provider.getSLOs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          name: "checkout availability",
          overall_status: [{ error_budget_remaining: 5.2, status: 99.8 }],
          thresholds: [{ target: 99.9 }],
          tags: ["service:checkout"],
        },
        {
          name: "auth availability",
          overall_status: [{ error_budget_remaining: 75.0, status: 99.95 }],
          thresholds: [{ target: 99.9 }],
          tags: ["service:auth"],
        },
        {
          name: "payments latency",
          overall_status: [{ error_budget_remaining: 3.0, status: 99.5 }],
          thresholds: [{ target: 99.9 }],
          tags: ["service:payments"],
        },
      ],
    });

    const result = await oncallBriefHandler(
      { timeframe: "24h", detail: "concise" },
      ctx,
    );

    // 2 at risk (budget < 10%), 1 healthy
    expect(result.content).toContain("at_risk: 2");
    expect(result.content).toContain("healthy: 1");
    // In concise mode, only at-risk SLOs shown (top 5)
    expect(result.content).toContain("checkout availability");
    expect(result.content).toContain("payments latency");
    expect(result.content).toContain("budget_remaining");
    expect(result.content).toContain("burn_rate");

    const hints = result.hints as string[];
    expect(hints.some((h: string) => h.includes("2 SLO(s) with budget < 10% remaining"))).toBe(true);
  });

  it("detailed mode includes all monitors, SLOs, and deploys without truncation", async () => {
    const ctx = createMockContext();
    const now = new Date().toISOString();

    // 7 alerting monitors — concise would truncate to 5
    const monitors = Array.from({ length: 7 }, (_, i) => ({
      name: `monitor-${i}`,
      overall_state: i < 4 ? "Alert" : "Warn",
      modified: now,
      tags: [`service:svc-${i}`],
    }));
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue(monitors);

    // 7 SLOs — mix of at_risk and healthy
    const slos = Array.from({ length: 7 }, (_, i) => ({
      name: `slo-${i}`,
      overall_status: [{ error_budget_remaining: i < 3 ? 5 : 80 }],
      thresholds: [{ target: 99.9 }],
      tags: [`service:svc-${i}`],
    }));
    (ctx.provider.getSLOs as ReturnType<typeof vi.fn>).mockResolvedValue({ data: slos });

    // 7 deploys
    const deploys = Array.from({ length: 7 }, (_, i) => ({
      date_happened: Math.floor(new Date(now).getTime() / 1000), text: `deploy-${i}`, tags: [`service:svc-${i}`],
    }));
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({ events: deploys });

    const result = await oncallBriefHandler(
      { timeframe: "8h", detail: "detailed", environment: "production" },
      ctx,
    );

    // All 7 monitors should be present in detailed mode
    for (let i = 0; i < 7; i++) {
      expect(result.content).toContain(`monitor-${i}`);
    }

    // All SLOs present (at_risk + healthy in detailed mode)
    for (let i = 0; i < 7; i++) {
      expect(result.content).toContain(`slo-${i}`);
    }

    // All deploys present
    for (let i = 0; i < 7; i++) {
      expect(result.content).toContain(`deploy-${i}`);
    }
  });

  it("concise mode limits monitors, SLOs, and deploys to top 5", async () => {
    const ctx = createMockContext();
    const now = new Date().toISOString();

    // 8 alerting monitors
    const monitors = Array.from({ length: 8 }, (_, i) => ({
      name: `alert-mon-${i}`,
      overall_state: "Alert",
      modified: now,
      tags: [`service:svc-${i}`],
    }));
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue(monitors);

    // 8 deploys
    const deploys = Array.from({ length: 8 }, (_, i) => ({
      date_happened: Math.floor(new Date(now).getTime() / 1000), text: `deploy-${i}`, tags: [`service:svc-${i}`],
    }));
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({ events: deploys });

    const result = await oncallBriefHandler(
      { timeframe: "8h", detail: "concise" },
      ctx,
    );

    // First 5 monitors should be present
    for (let i = 0; i < 5; i++) {
      expect(result.content).toContain(`alert-mon-${i}`);
    }
    // 6th, 7th, 8th monitors truncated in concise
    expect(result.content).not.toContain("alert-mon-5");

    // First 5 deploys present
    for (let i = 0; i < 5; i++) {
      expect(result.content).toContain(`deploy-${i}`);
    }
    expect(result.content).not.toContain("deploy-5");
  });

  it("handles degraded APIs with partial data hints", async () => {
    const ctx = createMockContext();

    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("Monitors API down"));
    (ctx.provider.getSLOs as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("SLOs timeout"));
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("Events error"));

    const result = await oncallBriefHandler(
      { timeframe: "8h", detail: "concise" },
      ctx,
    );

    const hints = result.hints as string[];
    expect(hints.some((h: string) => h.includes("Partial data: Monitors API unavailable"))).toBe(true);
    expect(hints.some((h: string) => h.includes("Partial data: SLOs API unavailable"))).toBe(true);
    expect(hints.some((h: string) => h.includes("Partial data: Events API unavailable"))).toBe(true);
  });

  it("includes open incidents with severity from fields fallback", async () => {
    const ctx = createMockContext();

    (ctx.provider.getIncidents as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { title: "Database outage", severity: "SEV-1" } },
        { attributes: { title: "Slow queries", fields: { severity: { value: "sev-3" } } } },
        { attributes: { title: "Unknown severity issue" } },
      ],
    });

    const result = await oncallBriefHandler(
      { timeframe: "8h", detail: "concise" },
      ctx,
    );

    expect(result.content).toContain("count: 3");
    expect(result.content).toContain("Database outage");
    expect(result.content).toContain("SEV-1");
    expect(result.content).toContain("Slow queries");
    expect(result.content).toContain("SEV-3");
    expect(result.content).toContain("Unknown severity issue");
    expect(result.content).toContain("UNKNOWN");
    expect(result.content).toContain("3 open incident(s)");

    const hints = result.hints as string[];
    expect(hints.some((h: string) => h.includes("3 open incident(s)"))).toBe(true);
  });

  it("handles deploy events with service from attrs.service and tag fallback", async () => {
    const ctx = createMockContext();
    const now = new Date().toISOString();

    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({
      events: [
        { date_happened: Math.floor(new Date(now).getTime() / 1000), text: "deploy A", tags: ["service:checkout-svc"] },
        { date_happened: Math.floor(new Date(now).getTime() / 1000), text: "deploy B", tags: ["service:payments-svc"] },
        { date_happened: Math.floor(new Date(now).getTime() / 1000), title: "config change", tags: [] },
      ],
    });

    const result = await oncallBriefHandler(
      { timeframe: "4h", detail: "concise" },
      ctx,
    );

    expect(result.content).toContain("checkout-svc");
    expect(result.content).toContain("payments-svc");
    expect(result.content).toContain("config change");

    const hints = result.hints as string[];
    expect(hints.some((h: string) => h.includes("3 deploy(s)"))).toBe(true);
  });

  it("uses default timeframe when unknown timeframe provided", async () => {
    const ctx = createMockContext();

    const result = await oncallBriefHandler(
      { timeframe: "99h" as any, detail: "concise" },
      ctx,
    );

    // Should still produce valid output with default 8h fallback
    expect(result.content).toContain("period");
    expect(result.content).toContain("99h");
  });

  it("uses default environment and detail when not specified", async () => {
    const ctx = createMockContext();

    const result = await oncallBriefHandler(
      { timeframe: "8h" },
      ctx,
    );

    expect(result.content).toContain("production");
    expect(result.content).toContain("all");
  });

  it("SLO section with no SLOs shows zero counts and no slos list", async () => {
    const ctx = createMockContext();

    (ctx.provider.getSLOs as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    const result = await oncallBriefHandler(
      { timeframe: "8h", detail: "concise" },
      ctx,
    );

    expect(result.content).toContain("at_risk: 0");
    expect(result.content).toContain("healthy: 0");
  });

  it("concise mode only shows at-risk SLOs, not healthy ones", async () => {
    const ctx = createMockContext();

    (ctx.provider.getSLOs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          name: "critical-slo",
          overall_status: [{ error_budget_remaining: 2.0 }],
          thresholds: [{ target: 99.9 }],
          tags: ["service:checkout"],
        },
        {
          name: "healthy-slo",
          overall_status: [{ error_budget_remaining: 90.0 }],
          thresholds: [{ target: 99.9 }],
          tags: ["service:auth"],
        },
      ],
    });

    const result = await oncallBriefHandler(
      { timeframe: "8h", detail: "concise" },
      ctx,
    );

    expect(result.content).toContain("critical-slo");
    // In concise mode, only at-risk SLOs shown, not healthy
    expect(result.content).not.toContain("healthy-slo");
  });

  it("detailed mode shows both at-risk and healthy SLOs", async () => {
    const ctx = createMockContext();

    (ctx.provider.getSLOs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          name: "critical-slo",
          overall_status: [{ error_budget_remaining: 2.0 }],
          thresholds: [{ target: 99.9 }],
          tags: ["service:checkout"],
        },
        {
          name: "healthy-slo",
          overall_status: [{ error_budget_remaining: 90.0 }],
          thresholds: [{ target: 99.9 }],
          tags: ["service:auth"],
        },
      ],
    });

    const result = await oncallBriefHandler(
      { timeframe: "8h", detail: "detailed" },
      ctx,
    );

    expect(result.content).toContain("critical-slo");
    expect(result.content).toContain("healthy-slo");
  });

  it("includes all 5 degradation messages when all APIs fail", async () => {
    const ctx = createMockContext();

    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("fail"));
    (ctx.provider.getSLOs as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("fail"));
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("fail"));
    (ctx.provider.getIncidents as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("fail"));
    (ctx.provider.getServiceCatalog as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("fail"));

    const result = await oncallBriefHandler(
      { timeframe: "8h", detail: "concise" },
      ctx,
    );

    const hints = result.hints as string[];
    expect(hints.filter((h: string) => h.includes("Partial data:")).length).toBe(5);
    expect(hints.some((h: string) => h.includes("Monitors API unavailable"))).toBe(true);
    expect(hints.some((h: string) => h.includes("SLOs API unavailable"))).toBe(true);
    expect(hints.some((h: string) => h.includes("Events API unavailable"))).toBe(true);
    expect(hints.some((h: string) => h.includes("Incidents API unavailable"))).toBe(true);
    expect(hints.some((h: string) => h.includes("Service Catalog API unavailable"))).toBe(true);

    // Should still show "No items require immediate attention" since no data
    expect(result.content).toContain("No items require immediate attention");
  });
});
