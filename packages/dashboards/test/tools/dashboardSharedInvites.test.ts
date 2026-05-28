import { describe, it, expect } from "vitest";
import { dashboardSharedInvitesHandler } from "../../src/tools/dashboardSharedInvites.js";
import { createMockContext } from "./testHelpers.js";

describe("dashboardSharedInvites handler", () => {
  it("returns CSV with correct headers and data", async () => {
    const ctx = createMockContext();
    (ctx.provider.getSharedDashboardInvites as ReturnType<typeof import("vitest").vi.fn>).mockResolvedValue({
      data: [
        { id: "inv-1", type: "shared_dashboard_invitation", attributes: { email: "user@co.com", access_type: "read", created_at: "2024-01-01" } },
      ],
    });
    const result = await dashboardSharedInvitesHandler({ token: "xxx", page_size: 20, page_number: 0, detail: "concise" }, ctx);
    expect(ctx.provider.getSharedDashboardInvites).toHaveBeenCalledWith("xxx", 20, 0);
    expect(result.content).toContain("email,access_type,created_at");
    expect(result.content).toContain("user@co.com");
    expect(result.content).toContain("read");
  });

  it("returns 0 invitations hint without error when empty", async () => {
    const ctx = createMockContext();
    const result = await dashboardSharedInvitesHandler({ token: "xxx", page_size: 20, page_number: 0, detail: "concise" }, ctx);
    expect(result.hints).toEqual(expect.arrayContaining([expect.stringContaining("0 invitations")]));
  });

  it("truncates on large result sets", async () => {
    const ctx = createMockContext();
    const data = Array.from({ length: 15 }, (_, i) => ({
      id: `inv-${i}`, type: "shared_dashboard_invitation",
      attributes: { email: `user${i}@co.com`, access_type: "read", created_at: "2024-01-01" },
    }));
    (ctx.provider.getSharedDashboardInvites as ReturnType<typeof import("vitest").vi.fn>).mockResolvedValue({ data });
    const result = await dashboardSharedInvitesHandler({ token: "xxx", page_size: 20, page_number: 0, detail: "concise" }, ctx);
    expect(result.hints).toEqual(expect.arrayContaining([expect.stringContaining("Showing 10 of 15 invitations")]));
  });
});
