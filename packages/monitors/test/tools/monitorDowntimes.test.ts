import { describe, it, expect, vi } from "vitest";
import { monitorDowntimesHandler } from "../../src/tools/monitorDowntimes.js";
import { createMockContext } from "./testHelpers.js";

describe("monitor_downtimes", () => {
  it("returns CSV with downtimes for monitor", async () => {
    const ctx = createMockContext();
    (ctx.provider.getMonitorDowntimes as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { id: "dt-1", attributes: { scope: "env:prod", schedule: { start: "2024-03-01T10:00:00Z", end: "2024-03-01T12:00:00Z" }, status: "active" } },
        { id: "dt-2", attributes: { scope: "env:prod", schedule: { start: "2024-02-01T10:00:00Z", end: "2024-02-01T12:00:00Z" }, status: "ended" } },
      ],
    });

    const result = await monitorDowntimesHandler({ monitor_id: 123, detail: "concise" }, ctx);

    expect(result.content).toContain("downtime_id,scope,start,end,active");
    expect(result.content).toContain("dt-1");
    expect(result.hints).toContain("2 downtimes for monitor #123");
  });

  it("handles empty downtimes (valid state)", async () => {
    const ctx = createMockContext();
    (ctx.provider.getMonitorDowntimes as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    const result = await monitorDowntimesHandler({ monitor_id: 456, detail: "concise" }, ctx);

    expect(result.hints).toContain("0 downtimes for monitor #456");
  });

  it("truncates to 10 rows in concise mode", async () => {
    const ctx = createMockContext();
    const data = Array.from({ length: 15 }, (_, i) => ({
      id: `dt-${i}`, attributes: { scope: `env:test${i}`, schedule: { start: "", end: "" }, status: "ended" },
    }));
    (ctx.provider.getMonitorDowntimes as ReturnType<typeof vi.fn>).mockResolvedValue({ data });

    const result = await monitorDowntimesHandler({ monitor_id: 100, detail: "concise" }, ctx);

    expect(result.hints).toContain("Showing 10 of 15 downtimes for monitor #100");
  });

  it("passes monitor_id to API", async () => {
    const ctx = createMockContext();
    (ctx.provider.getMonitorDowntimes as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    await monitorDowntimesHandler({ monitor_id: 789, detail: "concise" }, ctx);

    const call = (ctx.provider.getMonitorDowntimes as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(call[0]).toBe(789);
  });
});
