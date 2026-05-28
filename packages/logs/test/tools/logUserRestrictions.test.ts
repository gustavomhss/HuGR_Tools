import { describe, it, expect, vi } from "vitest";
import { logUserRestrictionsHandler } from "../../src/tools/logUserRestrictions.js";
import { createMockContext } from "./testHelpers.js";

describe("log_user_restrictions", () => {
  it("returns CSV with user restrictions", async () => {
    const ctx = createMockContext();
    (ctx.provider.getLogUserRestrictionQueries as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          id: "rq-1",
          type: "logs_restriction_queries",
          attributes: { restriction_query: "team:frontend" },
        },
        {
          id: "rq-2",
          type: "logs_restriction_queries",
          attributes: { restriction_query: "env:production" },
        },
      ],
    });

    const result = await logUserRestrictionsHandler(
      { user_id: "usr-123", detail: "concise" },
      ctx,
    );

    expect(result.content).toContain("restriction_query_id,restriction_query");
    expect(result.content).toContain("team:frontend");
    expect(result.content).toContain("rq-1");
    expect(result.hints).toContain("2 restriction queries apply to user");
  });

  it("handles empty user restrictions", async () => {
    const ctx = createMockContext();

    const result = await logUserRestrictionsHandler(
      { user_id: "usr-123", detail: "concise" },
      ctx,
    );

    expect(result.hints).toContain("0 restriction queries apply to user");
  });
});
