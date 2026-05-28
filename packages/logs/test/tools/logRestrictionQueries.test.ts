import { describe, it, expect, vi } from "vitest";
import { logRestrictionQueriesHandler } from "../../src/tools/logRestrictionQueries.js";
import { createMockContext } from "./testHelpers.js";

describe("log_restriction_queries", () => {
  it("returns CSV with restriction queries", async () => {
    const ctx = createMockContext();
    (ctx.provider.listLogRestrictionQueries as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          id: "rq-1",
          type: "logs_restriction_queries",
          attributes: {
            restriction_query: "team:backend",
            created_at: "2024-01-01T00:00:00Z",
          },
        },
        {
          id: "rq-2",
          type: "logs_restriction_queries",
          attributes: {
            restriction_query: "service:payments",
            created_at: "2024-02-01T00:00:00Z",
          },
        },
      ],
    });

    const result = await logRestrictionQueriesHandler({ detail: "concise" }, ctx);

    expect(result.content).toContain("id,restriction_query,created_at");
    expect(result.content).toContain("team:backend");
    expect(result.content).toContain("rq-1");
    expect(result.hints).toContain("2 restriction queries configured");
  });

  it("handles empty restriction queries", async () => {
    const ctx = createMockContext();

    const result = await logRestrictionQueriesHandler({ detail: "concise" }, ctx);

    expect(result.hints).toContain("0 restriction queries configured");
  });
});
