import { describe, it, expect, vi } from "vitest";
import { serviceEntrySpansHandler } from "../../src/tools/serviceEntrySpans.js";
import { createMockContext } from "./testHelpers.js";

describe("service_entry_spans", () => {
  it("returns CSV with entry spans sorted by request count", async () => {
    const ctx = createMockContext();
    (ctx.provider.aggregateSpans as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({
        data: {
          buckets: [
            { by: { resource_name: "GET /api/users" }, computes: { c0: 1000, c1: 50_000_000 } },
            { by: { resource_name: "POST /api/orders" }, computes: { c0: 300, c1: 80_000_000 } },
          ],
        },
      })
      .mockResolvedValueOnce({
        data: {
          buckets: [
            { by: { resource_name: "GET /api/users" }, computes: { c0: 50 } },
            { by: { resource_name: "POST /api/orders" }, computes: { c0: 15 } },
          ],
        },
      });

    const result = await serviceEntrySpansHandler(
      { service: "web", timeframe: "1h", environment: "production" },
      ctx,
    );

    expect(result.content).toContain("resource,requests,avg_duration_ms,error_rate_pct");
    expect(result.content).toContain("GET /api/users");
    expect(result.content).toContain("POST /api/orders");
    // error_rate_pct: GET /api/users = 50/1000*100 = 5.0, POST /api/orders = 15/300*100 = 5.0
    expect(result.content).toContain("5.0");
    expect(result.content).not.toContain("N/A");
    expect(result.hints.some((h) => h.includes("2 entry points"))).toBe(true);
  });

  it("throws noDataError when no buckets", async () => {
    const ctx = createMockContext();
    (ctx.provider.aggregateSpans as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({ data: { buckets: [] } })
      .mockResolvedValueOnce({ data: { buckets: [] } });

    await expect(
      serviceEntrySpansHandler({ service: "web", timeframe: "1h", environment: "production" }, ctx),
    ).rejects.toThrow("No data found");
  });

  it("reports top entry point in hints with req/min", async () => {
    const ctx = createMockContext();
    (ctx.provider.aggregateSpans as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({
        data: {
          buckets: [
            { by: { resource_name: "GET /health" }, computes: { c0: 5000, c1: 2_000_000 } },
          ],
        },
      })
      .mockResolvedValueOnce({
        data: {
          buckets: [
            { by: { resource_name: "GET /health" }, computes: { c0: 100 } },
          ],
        },
      });

    const result = await serviceEntrySpansHandler(
      { service: "web", timeframe: "1h", environment: "production" },
      ctx,
    );

    expect(result.hints.some((h) => h.includes("Top entry") && h.includes("GET /health"))).toBe(true);
    // 5000 requests / 60 minutes = 83.3 req/min
    expect(result.hints.some((h) => h.includes("req/min"))).toBe(true);
  });
});
