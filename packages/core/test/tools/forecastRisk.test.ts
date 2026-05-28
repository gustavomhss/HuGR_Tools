import { describe, it, expect, vi } from "vitest";
import { forecastRiskHandler } from "../../src/tools/forecastRisk.js";
import { createMockContext } from "./testHelpers.js";

describe("forecastRiskHandler", () => {
  it("returns risk assessment for a specific service", async () => {
    const ctx = createMockContext();
    const now = Date.now();
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockResolvedValue({
      series: [{ pointlist: Array.from({ length: 10 }, (_, i) => [now - (10 - i) * 60000, 0.01 + i * 0.002]) }],
    });

    const result = await forecastRiskHandler(
      { service: "checkout", risk_window: "7d", environment: "production" },
      ctx,
    );

    expect(result.content).toContain("forecast_risk");
    expect(result.hints).toBeInstanceOf(Array);
  });

  it("scans all services when service omitted", async () => {
    const ctx = createMockContext();
    (ctx.provider.getServiceCatalog as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { schema: { "dd-service": "checkout" } } },
        { attributes: { schema: { "dd-service": "payments" } } },
      ],
    });

    const result = await forecastRiskHandler(
      { risk_window: "7d", environment: "production" },
      ctx,
    );

    expect(result.content).toContain("forecast_risk");
    expect(result.hints).toBeInstanceOf(Array);
  });

  it("handles no data gracefully", async () => {
    const ctx = createMockContext();
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockResolvedValue({ series: [] });
    (ctx.provider.getSLOs as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    const result = await forecastRiskHandler(
      { service: "checkout", risk_window: "7d" },
      ctx,
    );

    expect(result.content).toContain("forecast_risk");
    expect(result.hints).toBeInstanceOf(Array);
  });

  it("detects critical risk when metrics are trending up fast", async () => {
    const ctx = createMockContext();
    // Error rate trending sharply up — from 1% to 4.8% over 10 points
    const points = Array.from({ length: 10 }, (_, i) => [Date.now() - (10 - i) * 60000, 1 + i * 0.42]);
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockResolvedValue({
      series: [{ pointlist: points }],
    });
    (ctx.provider.getSLOs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{
        name: "checkout-availability",
        tags: ["service:checkout"],
        overall_status: [{ error_budget_remaining: 5.0 }],
      }],
    });

    const result = await forecastRiskHandler(
      { service: "checkout", risk_window: "24h", environment: "production" },
      ctx,
    );

    expect(result.content).toContain("forecast_risk");
    expect(result.content).toContain("error_rate");
  });

  it("handles empty service catalog when no service specified", async () => {
    const ctx = createMockContext();
    (ctx.provider.getServiceCatalog as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    const result = await forecastRiskHandler(
      { risk_window: "7d" },
      ctx,
    );

    expect(result.content).toContain("No services found");
    expect(result.hints).toEqual(expect.arrayContaining([
      expect.stringContaining("No services found"),
    ]));
  });

  it("omits low-risk metrics when scanning all services", async () => {
    const ctx = createMockContext();
    (ctx.provider.getServiceCatalog as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { schema: { "dd-service": "checkout" } } },
        { attributes: { schema: { "dd-service": "payments" } } },
      ],
    });
    // Flat metrics — all low risk
    const points = Array.from({ length: 10 }, (_, i) => [Date.now() - (10 - i) * 60000, 0.1]);
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockResolvedValue({
      series: [{ pointlist: points }],
    });
    (ctx.provider.getSLOs as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    const result = await forecastRiskHandler(
      { risk_window: "7d" },
      ctx,
    );

    expect(result.content).toContain("forecast_risk");
    expect(result.hints).toEqual(expect.arrayContaining([
      expect.stringContaining("No metrics at medium risk or above"),
    ]));
  });

  it("includes SLO budget burn analysis with at-risk SLO", async () => {
    const ctx = createMockContext();
    const points = Array.from({ length: 10 }, (_, i) => [Date.now() - (10 - i) * 60000, 0.5]);
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockResolvedValue({
      series: [{ pointlist: points }],
    });
    (ctx.provider.getSLOs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{
        name: "checkout-latency-slo",
        tags: ["service:checkout"],
        overall_status: [{ error_budget_remaining: 3.0 }],
      }],
    });

    const result = await forecastRiskHandler(
      { service: "checkout", risk_window: "30d" },
      ctx,
    );

    expect(result.content).toContain("slo_budget_burn");
    expect(result.content).toContain("checkout");
  });

  it("generates highCount hint when SLO breach is 24h-72h away", async () => {
    const ctx = createMockContext();
    // Flat metrics — no error_rate/latency risk
    const points = Array.from({ length: 10 }, (_, i) => [Date.now() - (10 - i) * 60000, 0.001]);
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockResolvedValue({
      series: [{ pointlist: points }],
    });
    // SLO with budgetRemaining=20 → consumed=80 → breach at ~42h with 7d window → high risk
    (ctx.provider.getSLOs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{
        name: "checkout-slo",
        tags: ["service:checkout"],
        overall_status: [{ error_budget_remaining: 20.0 }],
      }],
    });

    const result = await forecastRiskHandler(
      { service: "checkout", risk_window: "7d", environment: "production" },
      ctx,
    );

    expect(result.hints).toEqual(
      expect.arrayContaining([
        expect.stringContaining("high risk"),
      ]),
    );
  });

  it("generates mediumCount hint when SLO breach is 3d-7d away", async () => {
    const ctx = createMockContext();
    // Flat metrics
    const points = Array.from({ length: 10 }, (_, i) => [Date.now() - (10 - i) * 60000, 0.001]);
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockResolvedValue({
      series: [{ pointlist: points }],
    });
    // SLO with budgetRemaining=40 → consumed=60 → breach at ~112h with 7d window → medium risk
    (ctx.provider.getSLOs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{
        name: "checkout-slo",
        tags: ["service:checkout"],
        overall_status: [{ error_budget_remaining: 40.0 }],
      }],
    });

    const result = await forecastRiskHandler(
      { service: "checkout", risk_window: "7d", environment: "production" },
      ctx,
    );

    expect(result.hints).toEqual(
      expect.arrayContaining([
        expect.stringContaining("medium risk"),
      ]),
    );
  });

  it("truncates long SLO names to 30 characters", async () => {
    const ctx = createMockContext();
    const points = Array.from({ length: 10 }, (_, i) => [Date.now() - (10 - i) * 60000, 0.001]);
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockResolvedValue({
      series: [{ pointlist: points }],
    });
    const longName = "this-is-a-very-long-slo-name-that-exceeds-thirty-characters";
    (ctx.provider.getSLOs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{
        name: longName,
        tags: ["service:checkout"],
        overall_status: [{ error_budget_remaining: 50.0 }],
      }],
    });

    const result = await forecastRiskHandler(
      { service: "checkout", risk_window: "7d" },
      ctx,
    );

    // Name should be truncated to 27 chars + "..."
    expect(result.content).toContain("...");
    // Should NOT contain the full long name in the metric column
    expect(result.content).not.toContain(longName);
  });

  it("handles 24h risk window correctly", async () => {
    const ctx = createMockContext();
    const points = Array.from({ length: 10 }, (_, i) => [Date.now() - (10 - i) * 60000, 2 + i * 0.5]);
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockResolvedValue({
      series: [{ pointlist: points }],
    });

    const result = await forecastRiskHandler(
      { service: "checkout", risk_window: "24h" },
      ctx,
    );

    expect(result.content).toContain("24h");
  });
});
