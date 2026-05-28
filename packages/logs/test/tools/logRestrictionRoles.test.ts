import { describe, it, expect, vi } from "vitest";
import { logRestrictionRolesHandler } from "../../src/tools/logRestrictionRoles.js";
import { createMockContext } from "./testHelpers.js";

describe("log_restriction_roles", () => {
  it("returns CSV with roles for restriction query", async () => {
    const ctx = createMockContext();
    (ctx.provider.listLogRestrictionQueryRoles as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { id: "role-1", type: "roles", attributes: { name: "Backend Team" } },
      ],
    });

    const result = await logRestrictionRolesHandler(
      { restriction_query_id: "rq-1", detail: "concise" },
      ctx,
    );

    expect(result.content).toContain("role_id,role_name");
    expect(result.content).toContain("Backend Team");
    expect(result.hints).toContain("1 roles assigned to restriction query");
  });

  it("handles empty roles", async () => {
    const ctx = createMockContext();

    const result = await logRestrictionRolesHandler(
      { restriction_query_id: "rq-1", detail: "concise" },
      ctx,
    );

    expect(result.hints).toContain("0 roles assigned to restriction query");
  });
});
