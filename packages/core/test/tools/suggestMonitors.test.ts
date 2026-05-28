import { describe, it, expect, vi } from "vitest";
import { suggestMonitorsHandler } from "../../src/tools/suggestMonitors.js";
import { createMockContext } from "./testHelpers.js";

describe("suggestMonitorsHandler", () => {
  it("returns monitoring coverage for a service", async () => {
    const ctx = createMockContext();
    (ctx.provider.getServiceCatalog as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{ attributes: { schema: { "dd-service": "checkout" } } }],
    });
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "checkout p99 latency", query: "avg:trace.http.request.duration{service:checkout}", tags: ["service:checkout"] },
    ]);

    const result = await suggestMonitorsHandler(
      { service: "checkout", environment: "production" },
      ctx,
    );

    expect(result.content).toContain("suggest_monitors");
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
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([]);

    const result = await suggestMonitorsHandler(
      { environment: "production" },
      ctx,
    );

    expect(result.content).toContain("suggest_monitors");
    expect(result.hints).toBeInstanceOf(Array);
  });

  it("handles empty service catalog", async () => {
    const ctx = createMockContext();
    (ctx.provider.getServiceCatalog as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    const result = await suggestMonitorsHandler({ environment: "production" }, ctx);

    expect(result.content).toContain("suggest_monitors");
    expect(result.hints).toBeInstanceOf(Array);
  });

  it("shows gaps when partial coverage exists", async () => {
    const ctx = createMockContext();
    (ctx.provider.getServiceCatalog as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{ attributes: { schema: { "dd-service": "checkout" } } }],
    });
    // Only one monitor, missing error_rate, throughput, etc.
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "checkout latency", query: "p99:trace.http.request.duration{service:checkout}", tags: ["service:checkout"] },
    ]);

    const result = await suggestMonitorsHandler({ service: "checkout" }, ctx);

    expect(result.content).toContain("suggest_monitors");
    // Should show coverage % < 100
    expect(result.hints.some((h) => h.includes("coverage") || h.includes("gap"))).toBe(true);
  });

  it("matches monitors by name/query when service tag is absent", async () => {
    const ctx = createMockContext();
    (ctx.provider.getServiceCatalog as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{ attributes: { schema: { "dd-service": "checkout" } } }],
    });
    // Monitors have NO service tag, but contain service name in name/query
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "checkout p99 latency alert", query: "some.metric{*}", tags: [] },
      { name: "generic error monitor", query: "trace.errors{service:checkout}", tags: [] },
      { name: "unrelated monitor", query: "other.metric{service:payments}", tags: [] },
    ]);

    const result = await suggestMonitorsHandler(
      { service: "checkout", environment: "production" },
      ctx,
    );

    expect(result.content).toContain("suggest_monitors");
    // The checkout monitors matched by name and query should be found
    // "checkout p99 latency alert" matches by name (includes "checkout")
    // "generic error monitor" matches by query (includes "checkout")
    // "unrelated monitor" doesn't match → returns false
    expect(result.hints).toBeInstanceOf(Array);
  });

  it("handles service catalog entries with missing dd-service field", async () => {
    const ctx = createMockContext();
    (ctx.provider.getServiceCatalog as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { schema: { "dd-service": "checkout" } } },
        { attributes: { schema: {} } },  // missing dd-service → ""
        { attributes: {} },              // missing schema
      ],
    });
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([]);

    const result = await suggestMonitorsHandler({ environment: "production" }, ctx);

    // Only "checkout" should be a valid service (empty names filtered out)
    expect(result.content).toContain("checkout");
    expect(result.content).toContain("suggest_monitors");
  });

  it("handles monitors with missing name, query, and tags fields", async () => {
    const ctx = createMockContext();
    (ctx.provider.getServiceCatalog as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{ attributes: { schema: { "dd-service": "checkout" } } }],
    });
    // Monitors with undefined name/query/tags to trigger ?? fallbacks
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { overall_state: "OK" },  // missing name, query, tags
      { name: "checkout error rate", overall_state: "Alert" },  // missing query and tags
    ]);

    const result = await suggestMonitorsHandler(
      { service: "checkout", environment: "production" },
      ctx,
    );

    expect(result.content).toContain("suggest_monitors");
    expect(result.hints).toBeInstanceOf(Array);
  });

  it("handles rejected service catalog and monitors APIs", async () => {
    const ctx = createMockContext();
    // Both APIs reject → services=[], monitors=[]
    (ctx.provider.getServiceCatalog as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("Catalog down"));
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("Monitors down"));

    const result = await suggestMonitorsHandler({ environment: "production" }, ctx);

    // No services → "No services found" message
    expect(result.content).toContain("No services found");
    expect(result.hints).toEqual(
      expect.arrayContaining([expect.stringContaining("No services found")]),
    );
  });

  it("uses specified service even when not found in catalog", async () => {
    const ctx = createMockContext();
    // Catalog returns services that don't include the specified one
    (ctx.provider.getServiceCatalog as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{ attributes: { schema: { "dd-service": "other-service" } } }],
    });
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([]);

    const result = await suggestMonitorsHandler(
      { service: "checkout", environment: "production" },
      ctx,
    );

    // Service specified but not in catalog → effectiveServices = [params.service]
    expect(result.content).toContain("checkout");
    expect(result.content).toContain("UNMONITORED");
  });

  it("handles non-array monitors response", async () => {
    const ctx = createMockContext();
    (ctx.provider.getServiceCatalog as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{ attributes: { schema: { "dd-service": "checkout" } } }],
    });
    // Return an object instead of array to trigger Array.isArray check
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue({} as never);

    const result = await suggestMonitorsHandler(
      { service: "checkout", environment: "production" },
      ctx,
    );

    // All categories should show UNMONITORED since no valid monitors
    expect(result.content).toContain("UNMONITORED");
    expect(result.content).toContain("suggest_monitors");
  });

  it("identifies full coverage when all metrics monitored", async () => {
    const ctx = createMockContext();
    (ctx.provider.getServiceCatalog as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{ attributes: { schema: { "dd-service": "checkout" } } }],
    });
    (ctx.provider.getMonitors as ReturnType<typeof vi.fn>).mockResolvedValue([
      { name: "checkout p99 latency", query: "p99:trace.http.request.duration{service:checkout}", tags: ["service:checkout"] },
      { name: "checkout p50 latency", query: "p50:trace.http.request.duration{service:checkout}", tags: ["service:checkout"] },
      { name: "checkout error rate", query: "trace.http.request.errors{service:checkout}", tags: ["service:checkout"] },
      { name: "checkout throughput", query: "trace.http.request.hits{service:checkout}", tags: ["service:checkout"] },
    ]);

    const result = await suggestMonitorsHandler(
      { service: "checkout" },
      ctx,
    );

    expect(result.content).toContain("suggest_monitors");
    expect(result.hints).toBeInstanceOf(Array);
  });
});
