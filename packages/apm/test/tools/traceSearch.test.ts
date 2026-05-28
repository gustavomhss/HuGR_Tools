import { describe, it, expect, vi } from "vitest";
import { traceSearchHandler } from "../../src/tools/traceSearch.js";
import { createMockContext } from "./testHelpers.js";

describe("trace_search", () => {
  it("returns CSV with matching traces", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchSpansAdvanced as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          attributes: {
            trace_id: "abc123",
            service: "web-service",
            resource_name: "GET /api/users",
            status: "ok",
            duration: 150_000_000, // 150ms in ns
            timestamp: "2024-01-01T00:00:00Z",
          },
        },
        {
          attributes: {
            trace_id: "def456",
            service: "web-service",
            resource_name: "POST /api/orders",
            status: "error",
            duration: 500_000_000, // 500ms in ns
            timestamp: "2024-01-01T00:01:00Z",
          },
        },
      ],
    });

    const result = await traceSearchHandler(
      { service: "web-service", timeframe: "1h", environment: "production", limit: 10 },
      ctx,
    );

    expect(result.content).toContain("trace_id,service,resource,status,duration_ms,timestamp");
    expect(result.content).toContain("abc123");
    expect(result.content).toContain("def456");
    expect(result.content).toContain("150.0");
    expect(result.content).toContain("500.0");
    expect(result.hints).toContain("Found 2 traces matching filters");
    expect(result.hints).toContain("1 with errors");
  });

  it("throws noDataError when no traces found", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchSpansAdvanced as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    await expect(
      traceSearchHandler({ service: "web-service", timeframe: "1h", environment: "production", limit: 10 }, ctx),
    ).rejects.toThrow("No data found");
  });

  it("builds correct query with all filters", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchSpansAdvanced as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{ attributes: { trace_id: "t1", service: "svc", resource_name: "r1", status: "error", duration: 100_000_000 } }],
    });

    await traceSearchHandler(
      { service: "web", resource: "GET /health", status: "error", min_duration_ms: 100, timeframe: "1h", environment: "staging", limit: 5 },
      ctx,
    );

    const call = (ctx.provider.searchSpansAdvanced as ReturnType<typeof vi.fn>).mock.calls[0]![0];
    expect(call.filter.query).toContain("service:web");
    expect(call.filter.query).toContain("env:staging");
    expect(call.filter.query).toContain('resource:"GET /health"');
    expect(call.filter.query).toContain("status:error");
    expect(call.filter.query).toContain("@duration:>100ms");
    expect(call.page.limit).toBe(5);
  });

  it("converts duration from nanoseconds to milliseconds", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchSpansAdvanced as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{ attributes: { trace_id: "t1", service: "svc", resource_name: "r1", duration: 250_000_000 } }],
    });

    const result = await traceSearchHandler(
      { service: "svc", timeframe: "1h", environment: "production", limit: 10 },
      ctx,
    );

    expect(result.content).toContain("250.0");
  });
});
