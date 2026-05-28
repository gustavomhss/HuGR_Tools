import { describe, it, expect } from "vitest";
import { dashboardWidgetsHandler } from "../../src/tools/dashboardWidgets.js";
import { createMockContext } from "./testHelpers.js";

describe("dashboardWidgets handler", () => {
  it("returns CSV with extracted widget data", async () => {
    const ctx = createMockContext();
    (ctx.provider.getDashboard as ReturnType<typeof import("vitest").vi.fn>).mockResolvedValue({
      id: "abc-123",
      widgets: [
        { id: 1, definition: { type: "timeseries", title: "Latency", requests: [{ q: "avg:trace.duration{service:web}" }] } },
        { id: 2, definition: { type: "note", title: "Info" } },
      ],
    });
    const result = await dashboardWidgetsHandler({ dashboard_id: "abc-123", detail: "concise" }, ctx);
    expect(result.content).toContain("widget_id,type,title,query");
    expect(result.content).toContain("timeseries");
    expect(result.content).toContain("Latency");
    expect(result.content).toContain("avg:trace.duration{service:web}");
  });

  it("throws noDataError when dashboard not found", async () => {
    const ctx = createMockContext();
    (ctx.provider.getDashboard as ReturnType<typeof import("vitest").vi.fn>).mockResolvedValue({});
    await expect(dashboardWidgetsHandler({ dashboard_id: "nonexistent", detail: "concise" }, ctx)).rejects.toThrow();
  });

  it("returns 0 widgets hint when dashboard exists but has no widgets", async () => {
    const ctx = createMockContext();
    (ctx.provider.getDashboard as ReturnType<typeof import("vitest").vi.fn>).mockResolvedValue({ id: "abc", widgets: [] });
    const result = await dashboardWidgetsHandler({ dashboard_id: "abc", detail: "concise" }, ctx);
    expect(result.hints).toEqual(expect.arrayContaining([expect.stringContaining("0 widgets")]));
  });

  it("truncates on large widget sets", async () => {
    const ctx = createMockContext();
    const widgets = Array.from({ length: 15 }, (_, i) => ({
      id: i, definition: { type: "query_value", title: `Widget ${i}`, requests: [{ q: `avg:metric${i}` }] },
    }));
    (ctx.provider.getDashboard as ReturnType<typeof import("vitest").vi.fn>).mockResolvedValue({ id: "abc", widgets });
    const result = await dashboardWidgetsHandler({ dashboard_id: "abc", detail: "concise" }, ctx);
    expect(result.hints).toEqual(expect.arrayContaining([expect.stringContaining("Showing 10 of 15 widgets")]));
  });

  it("flattens nested group widgets with path-based IDs", async () => {
    const ctx = createMockContext();
    (ctx.provider.getDashboard as ReturnType<typeof import("vitest").vi.fn>).mockResolvedValue({
      id: "abc",
      widgets: [
        {
          id: 100, definition: {
            type: "group", title: "Group A",
            widgets: [
              { id: 200, definition: { type: "timeseries", title: "CPU", requests: [{ q: "avg:cpu" }] } },
              { id: 201, definition: { type: "timeseries", title: "Mem", requests: [{ q: "avg:mem" }] } },
            ],
          },
        },
      ],
    });
    const result = await dashboardWidgetsHandler({ dashboard_id: "abc", detail: "concise" }, ctx);
    expect(result.content).toContain("100.0");
    expect(result.content).toContain("100.1");
    expect(result.content).toContain("CPU");
    expect(result.content).toContain("Mem");
  });
});
