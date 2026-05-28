import { describe, it, expect, vi } from "vitest";
import { traceComparisonHandler } from "../../src/tools/traceComparison.js";
import { createMockContext } from "./testHelpers.js";

describe("trace_comparison", () => {
  it("returns YAML comparison of two traces", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchSpansAdvanced as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({
        data: [
          { attributes: { service: "web", resource_name: "GET /", duration: 100_000_000, parent_id: undefined } },
          { attributes: { service: "db", resource_name: "SELECT", duration: 50_000_000, parent_id: "1" } },
        ],
      })
      .mockResolvedValueOnce({
        data: [
          { attributes: { service: "web", resource_name: "GET /", duration: 200_000_000, parent_id: undefined } },
          { attributes: { service: "db", resource_name: "SELECT", duration: 80_000_000, parent_id: "1" } },
          { attributes: { service: "cache", resource_name: "GET key", duration: 5_000_000, parent_id: "1" } },
        ],
      });

    const result = await traceComparisonHandler(
      { trace_id_a: "trace-a", trace_id_b: "trace-b" },
      ctx,
    );

    expect(result.content).toContain("trace_a");
    expect(result.content).toContain("trace_b");
    expect(result.content).toContain("delta");
    expect(result.hints.some((h) => h.includes("slower") || h.includes("faster"))).toBe(true);
    expect(result.hints.some((h) => h.includes("additional") || h.includes("fewer"))).toBe(true);
  });

  it("throws when both traces have no data", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchSpansAdvanced as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({ data: [] })
      .mockResolvedValueOnce({ data: [] });

    await expect(
      traceComparisonHandler({ trace_id_a: "a", trace_id_b: "b" }, ctx),
    ).rejects.toThrow();
  });

  it("reports extra services in delta", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchSpansAdvanced as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({
        data: [{ attributes: { service: "web", resource_name: "GET /", duration: 100_000_000 } }],
      })
      .mockResolvedValueOnce({
        data: [
          { attributes: { service: "web", resource_name: "GET /", duration: 150_000_000 } },
          { attributes: { service: "auth", resource_name: "verify", duration: 30_000_000 } },
        ],
      });

    const result = await traceComparisonHandler(
      { trace_id_a: "a", trace_id_b: "b" },
      ctx,
    );

    expect(result.hints.some((h) => h.includes("auth"))).toBe(true);
  });
});
