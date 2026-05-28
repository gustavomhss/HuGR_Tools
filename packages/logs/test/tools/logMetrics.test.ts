import { describe, it, expect, vi } from "vitest";
import { logMetricsHandler } from "../../src/tools/logMetrics.js";
import { createMockContext } from "./testHelpers.js";

describe("log_metrics", () => {
  it("returns CSV with log metrics", async () => {
    const ctx = createMockContext();
    (ctx.provider.listLogMetrics as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          id: "logs.page_views.count",
          type: "logs_metrics",
          attributes: {
            filter: { query: "source:web" },
            group_by: ["@http.url"],
            compute: { aggregation_type: "count" },
          },
        },
      ],
    });

    const result = await logMetricsHandler({ detail: "concise" }, ctx);

    expect(result.content).toContain("metric_id,filter_query,group_by,compute_type");
    expect(result.content).toContain("logs.page_views.count");
    expect(result.content).toContain("count");
    expect(result.hints).toContain("1 log-based metrics configured");
  });

  it("handles empty metrics", async () => {
    const ctx = createMockContext();

    const result = await logMetricsHandler({ detail: "concise" }, ctx);

    expect(result.hints).toContain("0 log-based metrics configured");
  });
});
