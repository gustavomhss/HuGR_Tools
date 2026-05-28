import { describe, it, expect, vi } from "vitest";
import { serviceOperationsHandler } from "../../src/tools/serviceOperations.js";
import { createMockContext } from "./testHelpers.js";

describe("service_operations", () => {
  it("returns CSV with operations sorted by request count", async () => {
    const ctx = createMockContext();
    (ctx.provider.aggregateSpans as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({
        data: {
          buckets: [
            { by: { resource_name: "GET /api/users" }, computes: { c0: 500, c1: 80_000_000, c2: 40_000_000_000 } },
            { by: { resource_name: "POST /api/orders" }, computes: { c0: 200, c1: 150_000_000, c2: 30_000_000_000 } },
          ],
        },
      })
      .mockResolvedValueOnce({
        data: {
          buckets: [
            { by: { resource_name: "GET /api/users" }, computes: { c0: 25 } },
            { by: { resource_name: "POST /api/orders" }, computes: { c0: 10 } },
          ],
        },
      });

    const result = await serviceOperationsHandler(
      { service: "web-api", timeframe: "1h", environment: "production", detail: "concise" },
      ctx,
    );

    expect(result.content).toContain("resource,requests,p99_ms,throughput_rpm,error_rate_pct");
    expect(result.content).toContain("GET /api/users");
    expect(result.content).toContain("POST /api/orders");
    // error_rate_pct: GET /api/users = 25/500*100 = 5.0, POST /api/orders = 10/200*100 = 5.0
    expect(result.content).toContain(",5.0");
    expect(result.content).not.toContain(",0\n");
    expect(result.hints).toContain("2 operations found");
  });

  it("throws noDataError when no buckets", async () => {
    const ctx = createMockContext();
    (ctx.provider.aggregateSpans as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({ data: { buckets: [] } })
      .mockResolvedValueOnce({ data: { buckets: [] } });

    await expect(
      serviceOperationsHandler({ service: "web", timeframe: "1h", environment: "production" }, ctx),
    ).rejects.toThrow("No data found");
  });

  it("reports slowest operation in hints", async () => {
    const ctx = createMockContext();
    (ctx.provider.aggregateSpans as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({
        data: {
          buckets: [
            { by: { resource_name: "GET /fast" }, computes: { c0: 1000, c1: 10_000_000 } },
            { by: { resource_name: "GET /slow" }, computes: { c0: 50, c1: 500_000_000 } },
          ],
        },
      })
      .mockResolvedValueOnce({
        data: {
          buckets: [
            { by: { resource_name: "GET /fast" }, computes: { c0: 5 } },
          ],
        },
      });

    const result = await serviceOperationsHandler(
      { service: "web", timeframe: "1h", environment: "production" },
      ctx,
    );

    expect(result.hints.some((h) => h.includes("Slowest") && h.includes("GET /slow"))).toBe(true);
  });
});
