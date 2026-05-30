import { describe, it, expect, vi, afterEach } from "vitest";
import { accountStructureOverviewHandler } from "./handler.js";

vi.mock("@aws-sdk/client-organizations", () => ({
  OrganizationsClient: vi.fn(function() {}),
  ListAccountsCommand: vi.fn(function() {}),
  DescribeOrganizationCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { costexplorer: { send: vi.fn() }, organizations: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("accountStructureOverviewHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns account structure", async () => {
    const ctx = makeCtx();
    ctx.provider.organizations.send
      .mockResolvedValueOnce({ Organization: { Id: "o-abc123", MasterAccountId: "111111111111", FeatureSet: "ALL" } })
      .mockResolvedValueOnce({ Accounts: [
        { Id: "111111111111", Name: "master", Email: "root@acme.com", Status: "ACTIVE", JoinedTimestamp: new Date("2024-01-01") },
        { Id: "222222222222", Name: "dev", Email: "dev@acme.com", Status: "ACTIVE", JoinedTimestamp: new Date("2024-06-01") },
      ]});
    const result = await accountStructureOverviewHandler({}, ctx);
    expect(result.content).toContain("Account Structure");
    expect(result.content).toContain("master");
    expect(result.content).toContain("o-abc123");
  });

  it("throws noDataError when no accounts", async () => {
    const ctx = makeCtx();
    ctx.provider.organizations.send
      .mockResolvedValueOnce({ Organization: { Id: "o-abc" } })
      .mockResolvedValueOnce({ Accounts: [] });
    await expect(accountStructureOverviewHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("throws when organizations API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.organizations.send.mockRejectedValueOnce(new Error("Cost Explorer error"));
    await expect(accountStructureOverviewHandler({}, ctx)).rejects.toThrow();
  });
});
