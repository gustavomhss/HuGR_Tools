import { describe, it, expect, vi, afterEach } from "vitest";
import { ouHierarchyMapHandler } from "./handler.js";

vi.mock("@aws-sdk/client-organizations", () => ({
  OrganizationsClient: vi.fn(function() {}),
  ListRootsCommand: vi.fn(function() {}),
  ListOrganizationalUnitsForParentCommand: vi.fn(function() {}),
  ListChildrenCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { costexplorer: { send: vi.fn() }, organizations: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("ouHierarchyMapHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns OU hierarchy", async () => {
    const ctx = makeCtx();
    ctx.provider.organizations.send
      .mockResolvedValueOnce({ Roots: [{ Id: "r-abc1" }] })
      .mockResolvedValueOnce({ OrganizationalUnits: [{ Id: "ou-abc1", Name: "Production" }, { Id: "ou-abc2", Name: "Development" }] })
      .mockResolvedValueOnce({ Children: [{ Id: "111111111111", Type: "ACCOUNT" }] });
    const result = await ouHierarchyMapHandler({}, ctx);
    expect(result.content).toContain("OU Hierarchy Map");
    expect(result.content).toContain("Production");
    expect(result.content).toContain("Development");
  });

  it("throws noDataError when no roots", async () => {
    const ctx = makeCtx();
    ctx.provider.organizations.send.mockResolvedValueOnce({ Roots: [] });
    await expect(ouHierarchyMapHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("throws when organizations API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.organizations.send.mockRejectedValueOnce(new Error("Cost Explorer error"));
    await expect(ouHierarchyMapHandler({}, ctx)).rejects.toThrow();
  });
});
