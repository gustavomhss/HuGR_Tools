import { describe, it, expect, vi } from "vitest";
import { downtimeListHandler } from "../../src/tools/downtimeList.js";
import { createMockContext } from "./testHelpers.js";

describe("downtime_list", () => {
  it("returns CSV with downtimes", async () => {
    const ctx = createMockContext();
    (ctx.provider.listDowntimes as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          id: "dt-1", attributes: { scope: "env:production", message: "Maintenance", schedule: { start: "2024-03-01T10:00:00Z", end: "2024-03-01T12:00:00Z" }, status: "active" },
          relationships: { created_by: { data: { id: "user-1" } } },
        },
        {
          id: "dt-2", attributes: { scope: "env:staging", message: "Deploy", schedule: { start: "2024-03-02T08:00:00Z", end: "2024-03-02T09:00:00Z" }, status: "ended" },
          relationships: { created_by: { data: { id: "user-2" } } },
        },
      ],
    });

    const result = await downtimeListHandler({ current_only: true, detail: "concise" }, ctx);

    expect(result.content).toContain("id,scope,message,start,end,active,creator");
    expect(result.content).toContain("dt-1");
    expect(result.content).toContain("env:production");
    expect(result.hints).toContain("2 downtimes listed");
    expect(result.hints).toContain("1 currently active");
  });

  it("handles empty downtimes list (valid state)", async () => {
    const ctx = createMockContext();
    (ctx.provider.listDowntimes as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    const result = await downtimeListHandler({ current_only: true, detail: "concise" }, ctx);

    expect(result.hints).toContain("0 downtimes listed");
  });

  it("truncates to 10 rows in concise mode", async () => {
    const ctx = createMockContext();
    const data = Array.from({ length: 15 }, (_, i) => ({
      id: `dt-${i}`, attributes: { scope: `env:test${i}`, message: "", schedule: { start: "", end: "" }, status: "ended" },
      relationships: { created_by: { data: { id: "user" } } },
    }));
    (ctx.provider.listDowntimes as ReturnType<typeof vi.fn>).mockResolvedValue({ data });

    const result = await downtimeListHandler({ current_only: false, detail: "concise" }, ctx);

    expect(result.hints).toContain("Showing 10 of 15 downtimes");
  });

  it("passes current_only to API", async () => {
    const ctx = createMockContext();
    (ctx.provider.listDowntimes as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    await downtimeListHandler({ current_only: false, detail: "concise" }, ctx);

    const call = (ctx.provider.listDowntimes as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(call[0]).toBe(false);
  });
});
