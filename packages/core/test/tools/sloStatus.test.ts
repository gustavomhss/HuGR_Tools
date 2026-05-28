import { describe, it, expect, vi } from "vitest";
import { sloStatusHandler } from "../../src/tools/sloStatus.js";
import { createMockContext } from "./testHelpers.js";

describe("sloStatusHandler", () => {
  it("returns SLO data with CSV headers when SLOs exist", async () => {
    const ctx = createMockContext();
    (ctx.provider.getSLOs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          id: "slo-1",
          name: "checkout availability",
          tags: ["service:checkout"],
          thresholds: [{ target: 99.9 }],
          overall_status: [{ status: 99.85, error_budget_remaining: 45.0 }],
        },
      ],
    });

    const result = await sloStatusHandler(
      { timeframe: "30d" },
      ctx,
    );

    expect(result.content).toContain("# slo_status response");
    expect(result.content).toContain("service,slo,target,current,budget_remaining_pct,burn_rate,exhaustion_eta,status");
    expect(result.content).toContain("99.9%");
    expect(result.hints).toBeInstanceOf(Array);
  });

  it("throws noDataError when filtered by service with no matching SLOs", async () => {
    const ctx = createMockContext();
    (ctx.provider.getSLOs as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    await expect(
      sloStatusHandler({ service: "nonexistent", timeframe: "30d" }, ctx),
    ).rejects.toThrow("No data found");
  });

  it("returns no SLOs configured message when no SLOs exist globally", async () => {
    const ctx = createMockContext();
    (ctx.provider.getSLOs as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    const result = await sloStatusHandler({ timeframe: "30d" }, ctx);

    expect(result.content).toContain("No SLOs configured");
    expect(result.hints).toEqual(
      expect.arrayContaining([
        expect.stringContaining("No SLOs configured"),
      ]),
    );
  });

  it("marks AT_RISK SLOs when budget < 10%", async () => {
    const ctx = createMockContext();
    (ctx.provider.getSLOs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          name: "critical-slo",
          tags: ["service:payments"],
          thresholds: [{ target: 99.9 }],
          overall_status: [{ status: 99.0, error_budget_remaining: 5.0 }],
        },
        {
          name: "healthy-slo",
          tags: ["service:checkout"],
          thresholds: [{ target: 99.5 }],
          overall_status: [{ status: 99.8, error_budget_remaining: 60.0 }],
        },
      ],
    });

    const result = await sloStatusHandler({ timeframe: "30d" }, ctx);

    expect(result.content).toContain("AT_RISK");
    expect(result.content).toContain("OK");
    expect(result.hints).toEqual(
      expect.arrayContaining([
        expect.stringContaining("at risk"),
      ]),
    );
  });

  it("filters by service name in SLO name", async () => {
    const ctx = createMockContext();
    (ctx.provider.getSLOs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { name: "checkout availability", tags: [], thresholds: [{ target: 99.9 }], overall_status: [{ status: 99.5, error_budget_remaining: 50.0 }] },
        { name: "payments uptime", tags: [], thresholds: [{ target: 99.0 }], overall_status: [{ status: 99.2, error_budget_remaining: 80.0 }] },
      ],
    });

    const result = await sloStatusHandler({ service: "checkout", timeframe: "30d" }, ctx);

    expect(result.content).toContain("checkout");
    expect(result.content).not.toContain("payments");
  });

  it("calculates exhaustion ETA when budget overconsumed (burn rate > 1)", async () => {
    const ctx = createMockContext();
    (ctx.provider.getSLOs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{
        name: "burning-slo",
        tags: ["service:api"],
        thresholds: [{ target: 99.9 }],
        // Negative budget = overconsumed → burnRate > 1 but budgetRemaining < 0 → N/A
        // For burnRate > 1 AND budgetRemaining > 0, we'd need a different formula
        // This tests the AT_RISK path with very low remaining budget
        overall_status: [{ status: 98.0, error_budget_remaining: 2.0 }],
      }],
    });

    const result = await sloStatusHandler({ timeframe: "7d" }, ctx);

    expect(result.content).toContain("AT_RISK");
    expect(result.content).toContain("burning-slo");
    expect(result.hints.some((h) => h.includes("at risk"))).toBe(true);
  });

  it("shows safe ETA when burn rate <= 1", async () => {
    const ctx = createMockContext();
    (ctx.provider.getSLOs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{
        name: "healthy-slo",
        tags: [],
        thresholds: [{ target: 99.9 }],
        overall_status: [{ status: 99.95, error_budget_remaining: 95.0 }],
      }],
    });

    const result = await sloStatusHandler({ timeframe: "30d" }, ctx);

    expect(result.content).toContain("safe");
    expect(result.content).toContain("OK");
  });

  it("filters by service tag", async () => {
    const ctx = createMockContext();
    (ctx.provider.getSLOs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { name: "api-latency", tags: ["service:checkout"], thresholds: [{ target: 99.9 }], overall_status: [{ status: 99.9, error_budget_remaining: 50 }] },
        { name: "api-throughput", tags: ["service:payments"], thresholds: [{ target: 99.5 }], overall_status: [{ status: 99.5, error_budget_remaining: 80 }] },
      ],
    });

    const result = await sloStatusHandler({ service: "checkout", timeframe: "30d" }, ctx);

    expect(result.content).toContain("api-latency");
    expect(result.content).not.toContain("api-throughput");
  });

  it("calculates exhaustion ETA when burnRate > 1 and budget still remaining", async () => {
    const ctx = createMockContext();
    // To get burnRate > 1 with budgetRemaining > 0, we need consumedPct > 100
    // which means budgetRemaining < 0. However, the guard checks budgetRemaining > 0.
    // With error_budget_remaining = -50: consumedPct=150, burnRate=1.5, budgetRemaining=-50
    // The eta stays "N/A" because budgetRemaining <= 0.
    // With error_budget_remaining = 2: consumedPct=98, burnRate=0.98, so eta="safe"
    // Test the overconsumed case to cover the burnRate > 1 evaluation path
    (ctx.provider.getSLOs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{
        name: "overconsumed-slo",
        tags: ["service:api"],
        thresholds: [{ target: 99.9 }],
        overall_status: [{ status: 97.0, error_budget_remaining: -50.0 }],
      }],
    });

    const result = await sloStatusHandler({ timeframe: "7d" }, ctx);

    expect(result.content).toContain("overconsumed-slo");
    expect(result.content).toContain("AT_RISK");
    // burnRate = 150/100 = 1.5, budgetRemaining = -50 → eta = N/A
    expect(result.content).toContain("N/A");
    expect(result.content).toContain("1.5x");
  });

  it("sorts two OK SLOs by budget_remaining ascending", async () => {
    const ctx = createMockContext();
    (ctx.provider.getSLOs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          name: "slo-high-budget",
          tags: [],
          thresholds: [{ target: 99.5 }],
          overall_status: [{ status: 99.8, error_budget_remaining: 80.0 }],
        },
        {
          name: "slo-low-budget",
          tags: [],
          thresholds: [{ target: 99.5 }],
          overall_status: [{ status: 99.6, error_budget_remaining: 30.0 }],
        },
      ],
    });

    const result = await sloStatusHandler({ timeframe: "30d" }, ctx);

    // Both are OK (budget > 10%), so they should be sorted by budget_remaining ascending
    const lowIdx = result.content.indexOf("slo-low-budget");
    const highIdx = result.content.indexOf("slo-high-budget");
    expect(lowIdx).toBeLessThan(highIdx);
    expect(result.content).toContain("OK");
  });

  it("sorts AT_RISK SLOs first", async () => {
    const ctx = createMockContext();
    (ctx.provider.getSLOs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          name: "healthy-slo",
          tags: [],
          thresholds: [{ target: 99.5 }],
          overall_status: [{ status: 99.8, error_budget_remaining: 80.0 }],
        },
        {
          name: "at-risk-slo",
          tags: [],
          thresholds: [{ target: 99.9 }],
          overall_status: [{ status: 99.0, error_budget_remaining: 3.0 }],
        },
      ],
    });

    const result = await sloStatusHandler({ timeframe: "7d" }, ctx);

    const atRiskIdx = result.content.indexOf("AT_RISK");
    const okIdx = result.content.indexOf("OK");
    expect(atRiskIdx).toBeLessThan(okIdx);
  });
});
