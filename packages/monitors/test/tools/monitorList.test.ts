import { describe, it, expect, vi } from "vitest";
import { monitorListHandler } from "../../src/tools/monitorList.js";
import { createMockContext } from "./testHelpers.js";

describe("monitor_list", () => {
  it("returns CSV with matching monitors", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchMonitors as ReturnType<typeof vi.fn>).mockResolvedValue({
      monitors: [
        { id: 123, name: "API Error Rate", type: "metric alert", overall_state: "Alert", tags: ["service:api", "env:prod"], creator: { email: "eng@co.com" }, modified: "2024-03-01T10:00:00Z" },
        { id: 124, name: "DB Latency", type: "metric alert", overall_state: "OK", tags: ["service:db"], creator: { email: "dba@co.com" }, modified: "2024-03-01T12:00:00Z" },
      ],
    });

    const result = await monitorListHandler({ limit: 30, detail: "concise" }, ctx);

    expect(result.content).toContain("id,name,type,status,tags,creator,modified");
    expect(result.content).toContain("API Error Rate");
    expect(result.content).toContain("DB Latency");
    expect(result.hints).toContain("Found 2 monitors");
  });

  it("throws noDataError when no monitors found", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchMonitors as ReturnType<typeof vi.fn>).mockResolvedValue({ monitors: [] });

    await expect(
      monitorListHandler({ limit: 30, detail: "concise" }, ctx),
    ).rejects.toThrow("No data found");
  });

  it("combines tags with query", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchMonitors as ReturnType<typeof vi.fn>).mockResolvedValue({
      monitors: [{ id: 1, name: "test", type: "metric alert", overall_state: "OK", tags: [] }],
    });

    await monitorListHandler({ query: "name:test", tags: "env:prod", limit: 30, detail: "concise" }, ctx);

    const call = (ctx.provider.searchMonitors as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(call[0]).toBe('name:test tag:"env:prod"');
  });

  it("includes status breakdown in hints", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchMonitors as ReturnType<typeof vi.fn>).mockResolvedValue({
      monitors: [
        { id: 1, name: "m1", type: "metric", overall_state: "Alert", tags: [] },
        { id: 2, name: "m2", type: "metric", overall_state: "OK", tags: [] },
        { id: 3, name: "m3", type: "metric", overall_state: "OK", tags: [] },
      ],
    });

    const result = await monitorListHandler({ limit: 30, detail: "concise" }, ctx);

    expect(result.hints.some((h: string) => h.includes("1 Alert") && h.includes("2 OK"))).toBe(true);
  });

  it("truncates to 10 rows in concise mode", async () => {
    const ctx = createMockContext();
    const monitors = Array.from({ length: 15 }, (_, i) => ({
      id: i, name: `Monitor ${i}`, type: "metric alert", overall_state: "OK", tags: [], modified: "",
    }));
    (ctx.provider.searchMonitors as ReturnType<typeof vi.fn>).mockResolvedValue({ monitors });

    const result = await monitorListHandler({ limit: 30, detail: "concise" }, ctx);

    expect(result.hints).toContain("Showing 10 of 15 monitors");
  });
});
