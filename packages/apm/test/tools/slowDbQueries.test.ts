import { describe, it, expect, vi } from "vitest";
import { slowDbQueriesHandler } from "../../src/tools/slowDbQueries.js";
import { createMockContext } from "./testHelpers.js";

describe("slow_db_queries", () => {
  it("returns CSV with slow DB queries sorted by duration", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchSpansAdvanced as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          attributes: {
            trace_id: "db-1",
            resource_name: "SELECT * FROM users WHERE id = ?",
            duration: 500_000_000,
            timestamp: "2024-01-01T00:00:00Z",
            meta: { "db.type": "postgresql" },
          },
        },
        {
          attributes: {
            trace_id: "db-2",
            resource_name: "INSERT INTO orders (user_id, total) VALUES (?, ?)",
            duration: 200_000_000,
            timestamp: "2024-01-01T00:01:00Z",
            meta: { "db.type": "postgresql" },
          },
        },
      ],
    });

    const result = await slowDbQueriesHandler(
      { service: "web", timeframe: "1h", environment: "production" },
      ctx,
    );

    expect(result.content).toContain("trace_id,db_type,query_summary,duration_ms,timestamp");
    expect(result.content).toContain("db-1");
    expect(result.content).toContain("postgresql");
    expect(result.hints).toContain("2 slow DB query(ies) found");
  });

  it("throws noDataError when no DB spans", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchSpansAdvanced as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    await expect(
      slowDbQueriesHandler({ service: "web", timeframe: "1h", environment: "production" }, ctx),
    ).rejects.toThrow("No data found");
  });

  it("reports slowest query and db type breakdown in hints", async () => {
    const ctx = createMockContext();
    (ctx.provider.searchSpansAdvanced as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { attributes: { trace_id: "d1", resource_name: "SELECT 1", duration: 800_000_000, meta: { "db.type": "mysql" } } },
        { attributes: { trace_id: "d2", resource_name: "SELECT 2", duration: 100_000_000, meta: { "db.type": "redis" } } },
      ],
    });

    const result = await slowDbQueriesHandler(
      { service: "web", timeframe: "1h", environment: "production" },
      ctx,
    );

    expect(result.hints.some((h) => h.includes("Slowest") && h.includes("800.0ms"))).toBe(true);
    expect(result.hints.some((h) => h.includes("mysql") && h.includes("redis"))).toBe(true);
  });
});
