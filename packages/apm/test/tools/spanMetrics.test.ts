import { describe, it, expect, vi } from "vitest";
import { spanMetricsHandler } from "../../src/tools/spanMetrics.js";
import { createMockContext } from "./testHelpers.js";

describe("span_metrics", () => {
  it("returns CSV with configured span metrics", async () => {
    const ctx = createMockContext();
    (ctx.provider.listSpansMetrics as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          id: "trace.web.hits",
          attributes: {
            filter: { query: "service:web" },
            group_by: [{ tag_key: "resource_name" }, { tag_key: "status" }],
            compute: { aggregation_type: "count" },
          },
        },
        {
          id: "trace.db.duration",
          attributes: {
            filter: { query: "service:db @span.type:sql" },
            group_by: [{ tag_key: "db.type" }],
            compute: { aggregation_type: "distribution" },
          },
        },
      ],
    });

    const result = await spanMetricsHandler({ detail: "concise" }, ctx);

    expect(result.content).toContain("metric_id,filter,group_by,compute_type");
    expect(result.content).toContain("trace.web.hits");
    expect(result.content).toContain("trace.db.duration");
    expect(result.hints).toContain("2 span-based metrics configured");
  });

  it("throws noDataError when no metrics configured", async () => {
    const ctx = createMockContext();
    (ctx.provider.listSpansMetrics as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    await expect(
      spanMetricsHandler({ detail: "concise" }, ctx),
    ).rejects.toThrow("No data found");
  });
});
