import { describe, it, expect, vi } from "vitest";
import { traceMapHandler } from "../../src/tools/traceMap.js";
import { createMockContext } from "./testHelpers.js";

describe("trace_map", () => {
  it("returns YAML with nodes, edges, and critical path", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchSpansAdvanced as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { span_id: "s1", service: "web", resource_name: "GET /", duration: 200_000_000 } },
        { attributes: { span_id: "s2", parent_id: "s1", service: "auth", resource_name: "verify", duration: 50_000_000 } },
        { attributes: { span_id: "s3", parent_id: "s1", service: "db", resource_name: "SELECT", duration: 100_000_000 } },
      ],
    });

    const result = await traceMapHandler({ trace_id: "trace-abc" }, ctx);

    expect(result.content).toContain("nodes");
    expect(result.content).toContain("edges");
    expect(result.content).toContain("critical_path");
    expect(result.content).toContain("web");
    expect(result.content).toContain("auth");
    expect(result.content).toContain("db");
    expect(result.content).toContain("## Hints");
    expect(result.hints.some((h) => h.includes("3 services"))).toBe(true);
  });

  it("throws noDataError when no spans found", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchSpansAdvanced as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    await expect(
      traceMapHandler({ trace_id: "missing-trace" }, ctx),
    ).rejects.toThrow("No data found");
  });

  it("builds edges from parent-child relationships", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchSpansAdvanced as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { span_id: "root", service: "gateway", resource_name: "route", duration: 300_000_000 } },
        { attributes: { span_id: "c1", parent_id: "root", service: "svc-a", resource_name: "handle", duration: 100_000_000 } },
        { attributes: { span_id: "c2", parent_id: "root", service: "svc-b", resource_name: "process", duration: 150_000_000 } },
      ],
    });

    const result = await traceMapHandler({ trace_id: "t1" }, ctx);

    expect(result.content).toContain("gateway");
    expect(result.content).toContain("svc-a");
    expect(result.content).toContain("svc-b");
    expect(result.hints.some((h) => h.includes("Critical path"))).toBe(true);
  });
});
