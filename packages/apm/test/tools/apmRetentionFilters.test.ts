import { describe, it, expect, vi } from "vitest";
import { apmRetentionFiltersHandler } from "../../src/tools/apmRetentionFilters.js";
import { createMockContext } from "./testHelpers.js";

describe("apm_retention_filters", () => {
  it("returns CSV with retention filters", async () => {
    const ctx = createMockContext();
    (ctx.provider.listRetentionFilters as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { name: "Keep errors", filter: { query: "status:error" }, rate: 1.0, enabled: true } },
        { attributes: { name: "Sample web", filter: { query: "service:web" }, rate: 0.1, enabled: true } },
        { attributes: { name: "Disabled filter", filter: { query: "*" }, rate: 0.01, enabled: false } },
      ],
    });

    const result = await apmRetentionFiltersHandler({ detail: "concise" }, ctx);

    expect(result.content).toContain("name,filter_query,rate_pct,enabled");
    expect(result.content).toContain("Keep errors");
    expect(result.content).toContain("100.0");
    expect(result.content).toContain("10.0");
    expect(result.hints).toContain("3 retention filters configured");
    expect(result.hints.some((h) => h.includes("Overall retention rate:"))).toBe(true);
  });

  it("throws noDataError when no filters", async () => {
    const ctx = createMockContext();
    (ctx.provider.listRetentionFilters as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    await expect(
      apmRetentionFiltersHandler({ detail: "concise" }, ctx),
    ).rejects.toThrow("No data found");
  });
});
