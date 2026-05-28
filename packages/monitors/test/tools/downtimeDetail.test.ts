import { describe, it, expect, vi } from "vitest";
import { downtimeDetailHandler } from "../../src/tools/downtimeDetail.js";
import { createMockContext } from "./testHelpers.js";

describe("downtime_detail", () => {
  it("returns YAML with downtime details", async () => {
    const ctx = createMockContext();
    (ctx.provider.getDowntime as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        id: "dt-1",
        attributes: {
          scope: "env:production",
          message: "Planned maintenance window",
          schedule: { start: "2024-03-01T10:00:00Z", end: "2024-03-01T14:00:00Z" },
          status: "active",
          monitor_identifier: { monitor_tags: ["service:api"] },
          display_timezone: "UTC",
          created_at: "2024-02-28T10:00:00Z",
        },
        relationships: { created_by: { data: { id: "user-1" } } },
      },
    });

    const result = await downtimeDetailHandler({ downtime_id: "dt-1", detail: "concise" }, ctx);

    expect(result.content).toContain("env:production");
    expect(result.content).toContain("Planned maintenance window");
    expect(result.hints).toContain("Downtime scope: env:production");
    expect(result.hints).toContain("Duration: 4h");
  });

  it("throws noDataError when downtime not found", async () => {
    const ctx = createMockContext();
    (ctx.provider.getDowntime as ReturnType<typeof vi.fn>).mockResolvedValue({ data: {} });

    await expect(
      downtimeDetailHandler({ downtime_id: "nonexistent", detail: "concise" }, ctx),
    ).rejects.toThrow("No data found");
  });

  it("includes status in hints", async () => {
    const ctx = createMockContext();
    (ctx.provider.getDowntime as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        id: "dt-1",
        attributes: { scope: "*", status: "canceled", schedule: {} },
      },
    });

    const result = await downtimeDetailHandler({ downtime_id: "dt-1", detail: "concise" }, ctx);

    expect(result.hints).toContain("Status: canceled");
  });
});
