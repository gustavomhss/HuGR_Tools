import { describe, it, expect, vi } from "vitest";
import { serviceHealthHandler } from "../../src/tools/serviceHealth.js";
import { createMockContext } from "./testHelpers.js";

describe("serviceHealthHandler", () => {
  it("returns health status for a specific service", async () => {
    const ctx = createMockContext();
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "checkout-latency", overall_state: "OK", modified: new Date().toISOString() },
    ]);
    (ctx.provider.getSLOs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          name: "checkout availability",
          thresholds: [{ target: 99.9 }],
          overall_status: [{ status: 99.95, error_budget_remaining: 50 }],
        },
      ],
    });

    const result = await serviceHealthHandler(
      { service: "checkout", environment: "production" },
      ctx,
    );

    expect(result.content).toContain("# service_health response");
    expect(result.content).toContain("checkout");
    expect(result.content).toContain("HEALTHY");
    expect(result.content).toContain("p99_latency_ms");
    expect(result.hints).toBeInstanceOf(Array);
  });

  it("returns CRITICAL status when monitors are alerting", async () => {
    const ctx = createMockContext();
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "error-rate-monitor", overall_state: "Alert", modified: new Date().toISOString() },
    ]);

    const result = await serviceHealthHandler(
      { service: "api-gateway" },
      ctx,
    );

    expect(result.content).toContain("CRITICAL");
    expect(result.hints).toEqual(
      expect.arrayContaining([
        expect.stringContaining("CRITICAL"),
      ]),
    );
  });

  it("returns UNKNOWN status when no monitors and no SLOs", async () => {
    const ctx = createMockContext();
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([]);
    (ctx.provider.getSLOs as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    const result = await serviceHealthHandler(
      { service: "new-service" },
      ctx,
    );

    expect(result.content).toContain("UNKNOWN");
    expect(result.hints).toEqual(
      expect.arrayContaining([
        expect.stringContaining("No SLOs configured"),
        expect.stringContaining("No monitors configured"),
      ]),
    );
  });

  it("lists all services when no service parameter provided", async () => {
    const ctx = createMockContext();
    (ctx.provider.getServiceCatalog as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { schema: { "dd-service": "checkout" } } },
        { attributes: { schema: { "dd-service": "payments" } } },
      ],
    });

    const result = await serviceHealthHandler(
      { environment: "production" },
      ctx,
    );

    expect(result.content).toContain("all services");
    expect(result.content).toContain("checkout");
    expect(result.content).toContain("payments");
    expect(result.hints).toEqual(
      expect.arrayContaining([
        expect.stringContaining("2 services found"),
      ]),
    );
  });

  it("returns DEGRADED status when SLO budget is low", async () => {
    const ctx = createMockContext();
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "latency-mon", overall_state: "OK" },
    ]);
    (ctx.provider.getSLOs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          name: "checkout-slo",
          thresholds: [{ target: 99.9 }],
          overall_status: [{ status: 99.5, error_budget_remaining: 5.0 }],
        },
      ],
    });

    const result = await serviceHealthHandler(
      { service: "checkout" },
      ctx,
    );

    expect(result.content).toContain("DEGRADED");
  });

  // When queryMetrics rejects, fetchCurrentMetrics handles it via Promise.allSettled
  // returning null values from extractLastValue. All metrics show N/A.
  it("shows N/A metrics when queryMetrics rejects (graceful degradation)", async () => {
    const ctx = createMockContext();
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("Metrics API down"));
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "health-mon", overall_state: "OK" },
    ]);
    (ctx.provider.getSLOs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          name: "checkout availability",
          thresholds: [{ target: 99.9 }],
          overall_status: [{ status: 99.95, error_budget_remaining: 50 }],
        },
      ],
    });

    const result = await serviceHealthHandler(
      { service: "checkout", environment: "production" },
      ctx,
    );

    // Metrics are null → extractLastValue returns null → fmtVal returns "N/A"
    expect(result.content).toContain("N/A");
    expect(result.content).toContain("HEALTHY");
  });

  // Line 276: nullMetrics() called when fetchCurrentMetrics itself rejects
  // (synchronous throw causes the async function to reject before Promise.allSettled)
  it("uses nullMetrics fallback and reports degradation when fetchCurrentMetrics throws", async () => {
    const ctx = createMockContext();
    // Synchronous throw causes fetchCurrentMetrics to reject entirely
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockImplementation(() => {
      throw new Error("Sync metrics failure");
    });
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "health-mon", overall_state: "OK" },
    ]);
    (ctx.provider.getSLOs as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          name: "checkout availability",
          thresholds: [{ target: 99.9 }],
          overall_status: [{ status: 99.95, error_budget_remaining: 50 }],
        },
      ],
    });

    const result = await serviceHealthHandler(
      { service: "checkout", environment: "production" },
      ctx,
    );

    // nullMetrics returns all null → fmtVal shows N/A
    expect(result.content).toContain("N/A");
    expect(result.content).toContain("HEALTHY");
    // metricsResult.status === "rejected" adds degradation hint
    expect(result.hints).toEqual(
      expect.arrayContaining([
        expect.stringContaining("Partial data: Metrics API unavailable"),
      ]),
    );
  });

  it("shows recent deploy hint when deploy event exists", async () => {
    const now = Date.now();
    const ctx = createMockContext();
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "health-mon", overall_state: "OK" },
    ]);
    // Deploy event with timestamp and message
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{
        attributes: {
          message: "Deployed checkout v3.0",
          timestamp: new Date(now - 10 * 60_000).toISOString(),
        },
      }],
    });

    const result = await serviceHealthHandler(
      { service: "checkout", environment: "production" },
      ctx,
    );

    expect(result.content).toContain("Deployed checkout v3.0");
    expect(result.content).toContain("min ago");
    expect(result.hints).toEqual(
      expect.arrayContaining([
        expect.stringContaining("Recent deploy"),
      ]),
    );
  });

  it("shows deploy with fallbacks when attributes are missing", async () => {
    const ctx = createMockContext();
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "health-mon", overall_state: "OK" },
    ]);
    // Deploy with no timestamp and no message
    (ctx.provider.searchEvents as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{ attributes: {} }],
    });

    const result = await serviceHealthHandler(
      { service: "checkout" },
      ctx,
    );

    // Should use "deploy" as fallback message and Date.now() as timestamp
    expect(result.content).toContain("deploy");
    expect(result.content).toContain("min ago");
  });

  it("handles non-array monitors response", async () => {
    const ctx = createMockContext();
    // getMonitors returns non-array → Array.isArray check
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue({} as never);

    const result = await serviceHealthHandler(
      { service: "checkout" },
      ctx,
    );

    // With empty monitors array fallback + no SLOs = UNKNOWN
    expect(result.content).toContain("UNKNOWN");
  });

  it("handles metrics with null point values", async () => {
    const ctx = createMockContext();
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "health-mon", overall_state: "OK" },
    ]);
    // Return pointlist with null second element
    (ctx.provider.queryMetrics as ReturnType<typeof vi.fn>).mockResolvedValue({
      series: [{ pointlist: [[Date.now(), null]] }],
    });

    const result = await serviceHealthHandler(
      { service: "checkout" },
      ctx,
    );

    // extractLastValue with null val → returns null → fmtVal shows "N/A"
    expect(result.content).toContain("N/A");
  });

  it("handles service catalog entries with missing dd-service", async () => {
    const ctx = createMockContext();
    (ctx.provider.getServiceCatalog as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { schema: { "dd-service": "checkout" } } },
        { attributes: {} },  // missing schema
      ],
    });

    const result = await serviceHealthHandler(
      { environment: "production" },
      ctx,
    );

    expect(result.content).toContain("checkout");
    // Missing dd-service falls back to "unknown"
    expect(result.content).toContain("unknown");
  });

  // Cover SLOs rejected and monitors rejected (lines 112, 113)
  it("reports degradation when SLOs and monitors APIs are rejected", async () => {
    const ctx = createMockContext();
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockImplementation(() => {
      throw new Error("Monitors down");
    });
    (ctx.provider.getSLOs as ReturnType<typeof vi.fn>).mockImplementation(() => {
      throw new Error("SLOs down");
    });

    const result = await serviceHealthHandler(
      { service: "checkout", environment: "production" },
      ctx,
    );

    expect(result.content).toContain("UNKNOWN");
    expect(result.hints).toEqual(
      expect.arrayContaining([
        expect.stringContaining("Partial data: SLOs API unavailable"),
        expect.stringContaining("Partial data: Monitors API unavailable"),
      ]),
    );
  });
});
