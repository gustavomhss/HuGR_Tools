import { describe, it, expect, vi } from "vitest";
import { sloReportHandler } from "../../src/tools/sloReport.js";
import { createMockContext } from "./testHelpers.js";

describe("slo_report", () => {
  it("returns YAML with report status", async () => {
    const ctx = createMockContext();
    (ctx.provider.getSLOReportStatus as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        id: "report-1",
        attributes: {
          status: "completed",
          created_at: "2024-03-01T10:00:00Z",
          slo_ids: ["slo-1", "slo-2"],
          timeframe: { from: "2024-02-01", to: "2024-03-01" },
        },
      },
    });

    const result = await sloReportHandler({ report_id: "report-1", detail: "concise" }, ctx);

    expect(result.content).toContain("report-1");
    expect(result.content).toContain("completed");
    expect(result.hints).toContain("Report status: completed");
    expect(result.hints).toContain("Reports are created via Datadog UI or API");
  });

  it("throws noDataError when report not found", async () => {
    const ctx = createMockContext();
    (ctx.provider.getSLOReportStatus as ReturnType<typeof vi.fn>).mockResolvedValue({ data: {} });

    await expect(
      sloReportHandler({ report_id: "nonexistent", detail: "concise" }, ctx),
    ).rejects.toThrow("No data found");
  });

  it("handles in-progress report", async () => {
    const ctx = createMockContext();
    (ctx.provider.getSLOReportStatus as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        id: "report-2",
        attributes: { status: "in_progress", created_at: "2024-03-01T12:00:00Z" },
      },
    });

    const result = await sloReportHandler({ report_id: "report-2", detail: "concise" }, ctx);

    expect(result.hints).toContain("Report status: in_progress");
  });
});
