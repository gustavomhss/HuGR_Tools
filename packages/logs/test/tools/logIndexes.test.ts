import { describe, it, expect, vi } from "vitest";
import { logIndexesHandler } from "../../src/tools/logIndexes.js";
import { createMockContext } from "./testHelpers.js";

describe("log_indexes", () => {
  it("returns CSV with index configuration", async () => {
    const ctx = createMockContext();
    (ctx.provider.getLogIndexOrder as ReturnType<typeof vi.fn>).mockResolvedValue({
      index_names: ["main", "security"],
    });
    (ctx.provider.listLogIndexes as ReturnType<typeof vi.fn>).mockResolvedValue({
      indexes: [
        { name: "main", filter: { query: "*" }, num_retention_days: 30, daily_limit: 1000000, daily_usage: 500000, is_rate_limited: false },
        { name: "security", filter: { query: "source:firewall" }, num_retention_days: 90, daily_limit: 500000, daily_usage: 100000, is_rate_limited: false },
      ],
    });

    const result = await logIndexesHandler(
      { detail: "concise" },
      ctx,
    );

    expect(result.content).toContain("name,filter_query,retention_days,daily_limit,daily_usage,is_rate_limited,order");
    expect(result.content).toContain("main");
    expect(result.content).toContain("security");
    // main is first in order → order 1, security is second → order 2
    expect(result.content).toMatch(/main.*1/);
    expect(result.content).toMatch(/security.*2/);
    expect(result.hints).toContain("2 indexes configured");
  });

  it("handles empty indexes", async () => {
    const ctx = createMockContext();
    (ctx.provider.getLogIndexOrder as ReturnType<typeof vi.fn>).mockResolvedValue({
      index_names: [],
    });
    (ctx.provider.listLogIndexes as ReturnType<typeof vi.fn>).mockResolvedValue({
      indexes: [],
    });

    const result = await logIndexesHandler(
      { detail: "concise" },
      ctx,
    );

    // Should NOT throw — just report 0 indexes
    expect(result.hints).toContain("0 indexes configured");
  });

  it("reports max retention days", async () => {
    const ctx = createMockContext();
    (ctx.provider.getLogIndexOrder as ReturnType<typeof vi.fn>).mockResolvedValue({
      index_names: ["short", "long"],
    });
    (ctx.provider.listLogIndexes as ReturnType<typeof vi.fn>).mockResolvedValue({
      indexes: [
        { name: "short", filter: { query: "*" }, num_retention_days: 15, is_rate_limited: false },
        { name: "long", filter: { query: "source:audit" }, num_retention_days: 90, is_rate_limited: false },
      ],
    });

    const result = await logIndexesHandler(
      { detail: "concise" },
      ctx,
    );

    // Hint should report max retention of 90 days
    expect(result.hints).toContain("Max retention: 90 days");
  });

  it("calls both getLogIndexOrder and listLogIndexes", async () => {
    const ctx = createMockContext();
    (ctx.provider.getLogIndexOrder as ReturnType<typeof vi.fn>).mockResolvedValue({
      index_names: [],
    });
    (ctx.provider.listLogIndexes as ReturnType<typeof vi.fn>).mockResolvedValue({
      indexes: [],
    });

    await logIndexesHandler({ detail: "concise" }, ctx);

    expect(ctx.provider.getLogIndexOrder).toHaveBeenCalledTimes(1);
    expect(ctx.provider.listLogIndexes).toHaveBeenCalledTimes(1);
  });
});
