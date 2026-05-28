import { describe, it, expect, vi } from "vitest";
import { monitorTemplatesHandler } from "../../src/tools/monitorTemplates.js";
import { createMockContext } from "./testHelpers.js";

describe("monitor_templates", () => {
  it("returns CSV with templates", async () => {
    const ctx = createMockContext();
    (ctx.provider.listMonitorTemplates as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { id: "tpl-1", attributes: { name: "High Error Rate", monitor_type: "metric alert", created_by: "admin@co.com", created_at: "2024-01-10T08:00:00Z" } },
        { id: "tpl-2", attributes: { name: "Low Throughput", monitor_type: "metric alert", created_by: "sre@co.com", created_at: "2024-02-15T09:00:00Z" } },
      ],
    });

    const result = await monitorTemplatesHandler({ detail: "concise" }, ctx);

    expect(result.content).toContain("id,name,type,created_by,created_at");
    expect(result.content).toContain("High Error Rate");
    expect(result.hints).toContain("2 monitor templates available");
  });

  it("handles empty templates list (valid state)", async () => {
    const ctx = createMockContext();
    (ctx.provider.listMonitorTemplates as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    const result = await monitorTemplatesHandler({ detail: "concise" }, ctx);

    expect(result.hints).toContain("0 monitor templates available");
  });

  it("truncates to 10 rows in concise mode", async () => {
    const ctx = createMockContext();
    const templates = Array.from({ length: 15 }, (_, i) => ({
      id: `tpl-${i}`, attributes: { name: `Template ${i}`, monitor_type: "metric alert", created_by: "admin", created_at: "" },
    }));
    (ctx.provider.listMonitorTemplates as ReturnType<typeof vi.fn>).mockResolvedValue({ data: templates });

    const result = await monitorTemplatesHandler({ detail: "concise" }, ctx);

    expect(result.hints).toContain("Showing 10 of 15 monitor templates available");
  });
});
