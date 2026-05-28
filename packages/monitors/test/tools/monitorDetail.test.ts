import { describe, it, expect, vi } from "vitest";
import { monitorDetailHandler } from "../../src/tools/monitorDetail.js";
import { createMockContext } from "./testHelpers.js";

describe("monitor_detail", () => {
  it("returns YAML with monitor configuration", async () => {
    const ctx = createMockContext();
    (ctx.provider.getMonitor as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: 123,
      name: "API Error Rate",
      type: "metric alert",
      query: "avg(last_5m):...",
      message: "Alert! Error rate high",
      thresholds: { critical: 0.05, warning: 0.02 },
      tags: ["service:api", "env:prod"],
      options: { notify_no_data: true },
      overall_state: "Alert",
      created: "2024-01-15T08:30:00Z",
      modified: "2024-03-01T10:00:00Z",
      creator: { email: "eng@co.com" },
    });

    const result = await monitorDetailHandler({ monitor_id: 123, detail: "concise" }, ctx);

    expect(result.content).toContain("API Error Rate");
    expect(result.content).toContain("metric alert");
    expect(result.content).toContain("Alert! Error rate high");
    expect(result.hints).toContain("Monitor status: Alert");
  });

  it("throws noDataError when monitor not found", async () => {
    const ctx = createMockContext();
    (ctx.provider.getMonitor as ReturnType<typeof vi.fn>).mockResolvedValue({});

    await expect(
      monitorDetailHandler({ monitor_id: 999, detail: "concise" }, ctx),
    ).rejects.toThrow("No data found");
  });

  it("includes modification date in hints", async () => {
    const ctx = createMockContext();
    (ctx.provider.getMonitor as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: 1, name: "test", type: "metric", overall_state: "OK", modified: "2024-03-01T10:00:00Z",
    });

    const result = await monitorDetailHandler({ monitor_id: 1, detail: "concise" }, ctx);

    expect(result.hints.some((h: string) => h.includes("Last modified:"))).toBe(true);
  });
});
