import { describe, it, expect, vi } from "vitest";
import { logArchiveRolesHandler } from "../../src/tools/logArchiveRoles.js";
import { createMockContext } from "./testHelpers.js";

describe("log_archive_roles", () => {
  it("returns CSV with roles", async () => {
    const ctx = createMockContext();
    (ctx.provider.listLogArchiveRoles as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { id: "role-1", type: "roles", attributes: { name: "Admin" } },
        { id: "role-2", type: "roles", attributes: { name: "Read Only" } },
      ],
    });

    const result = await logArchiveRolesHandler(
      { archive_id: "arch-1", detail: "concise" },
      ctx,
    );

    expect(result.content).toContain("role_id,role_name");
    expect(result.content).toContain("Admin");
    expect(result.content).toContain("Read Only");
    expect(result.hints).toContain("2 roles with read access to archive");
  });

  it("handles empty roles", async () => {
    const ctx = createMockContext();

    const result = await logArchiveRolesHandler(
      { archive_id: "arch-1", detail: "concise" },
      ctx,
    );

    expect(result.hints).toContain("0 roles with read access to archive");
  });
});
