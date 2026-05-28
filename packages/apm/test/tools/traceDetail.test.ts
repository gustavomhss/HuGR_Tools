import { describe, it, expect, vi } from "vitest";
import { traceDetailHandler } from "../../src/tools/traceDetail.js";
import { createMockContext } from "./testHelpers.js";

describe("trace_detail", () => {
  it("returns YAML span tree for valid trace_id", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchSpansAdvanced as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { service: "web-api", resource_name: "GET /users", duration: 100_000_000, status: "ok" } },
        { attributes: { service: "web-api", resource_name: "db.query", duration: 50_000_000, status: "ok" } },
        { attributes: { service: "auth-service", resource_name: "POST /verify", duration: 30_000_000, status: "ok" } },
      ],
    });

    const result = await traceDetailHandler({ trace_id: "abc123" }, ctx);

    expect(result.content).toContain("trace_id: abc123");
    expect(result.content).toContain("web-api");
    expect(result.content).toContain("auth-service");
    expect(result.hints).toContain("Trace has 3 spans across 2 service(s)");
  });

  it("throws error when trace has no spans", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchSpansAdvanced as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    await expect(
      traceDetailHandler({ trace_id: "nonexistent" }, ctx),
    ).rejects.toThrow("No spans found");
  });

  it("reports error spans in hints", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchSpansAdvanced as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { service: "svc", resource_name: "op1", duration: 10_000_000, status: "error" } },
        { attributes: { service: "svc", resource_name: "op2", duration: 20_000_000, status: "ok" } },
      ],
    });

    const result = await traceDetailHandler({ trace_id: "err-trace" }, ctx);

    expect(result.hints.some((h) => h.includes("1 span(s) with error status"))).toBe(true);
  });
});
