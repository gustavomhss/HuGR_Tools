import { describe, it, expect, vi } from "vitest";
import { monitorGroupsHandler } from "../../src/tools/monitorGroups.js";
import { createMockContext } from "./testHelpers.js";

describe("monitor_groups", () => {
  it("returns CSV with monitor groups", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchMonitorGroups as ReturnType<typeof vi.fn>).mockResolvedValue({
      groups: [
        { monitor_id: 123, monitor_name: "Error Rate", group: "host:app1", status: "Alert", last_triggered_ts: 1709286000 },
        { monitor_id: 123, monitor_name: "Error Rate", group: "host:app2", status: "OK", last_triggered_ts: null },
      ],
    });

    const result = await monitorGroupsHandler({ query: "name:Error", limit: 10, detail: "concise" }, ctx);

    expect(result.content).toContain("monitor_id,monitor_name,group,status,last_triggered_ts");
    expect(result.content).toContain("host:app1");
    expect(result.content).toContain("host:app2");
    expect(result.hints).toContain("Found 2 monitor groups");
  });

  it("throws noDataError when no groups found", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchMonitorGroups as ReturnType<typeof vi.fn>).mockResolvedValue({ groups: [] });

    await expect(
      monitorGroupsHandler({ query: "nonexistent", limit: 10, detail: "concise" }, ctx),
    ).rejects.toThrow("No data found");
  });

  it("truncates to 10 rows in concise mode", async () => {
    const ctx = createMockContext();
    const groups = Array.from({ length: 15 }, (_, i) => ({
      monitor_id: i, monitor_name: `Monitor ${i}`, group: `host:app${i}`, status: "OK",
    }));
    (ctx.provider.searchMonitorGroups as ReturnType<typeof vi.fn>).mockResolvedValue({ groups });

    const result = await monitorGroupsHandler({ query: "*", limit: 50, detail: "concise" }, ctx);

    expect(result.hints).toContain("Showing 10 of 15 monitor groups");
  });

  it("counts alert state groups in hints", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchMonitorGroups as ReturnType<typeof vi.fn>).mockResolvedValue({
      groups: [
        { monitor_id: 1, monitor_name: "m1", group: "g1", status: "Alert" },
        { monitor_id: 1, monitor_name: "m1", group: "g2", status: "Alert" },
        { monitor_id: 1, monitor_name: "m1", group: "g3", status: "OK" },
      ],
    });

    const result = await monitorGroupsHandler({ query: "*", limit: 10, detail: "concise" }, ctx);

    expect(result.hints).toContain("2 in alert state");
  });
});
