import { describe, it, expect, vi, afterEach } from "vitest";
import { accountComplianceCheckHandler } from "./handler.js";

vi.mock("@aws-sdk/client-organizations", () => ({
  OrganizationsClient: vi.fn(function() {}),
  ListAccountsCommand: vi.fn(function() {}),
  ListPoliciesForTargetCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { costexplorer: { send: vi.fn() }, organizations: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("accountComplianceCheckHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns compliance check results", async () => {
    const ctx = makeCtx();
    ctx.provider.organizations.send
      .mockResolvedValueOnce({ Accounts: [
        { Id: "111111111111", Name: "master", Email: "root@acme.com", Status: "ACTIVE" },
        { Id: "222222222222", Name: "dev", Email: "dev@acme.com", Status: "ACTIVE" },
      ]})
      .mockResolvedValueOnce({ Policies: [{ Id: "p-1" }] })
      .mockResolvedValueOnce({ Policies: [] });
    const result = await accountComplianceCheckHandler({}, ctx);
    expect(result.content).toContain("Account Compliance Check");
    expect(result.content).toContain("COMPLIANT");
    expect(result.content).toContain("NON-COMPLIANT");
  });

  it("throws noDataError when no accounts", async () => {
    const ctx = makeCtx();
    ctx.provider.organizations.send.mockResolvedValueOnce({ Accounts: [] });
    await expect(accountComplianceCheckHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("throws when organizations API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.organizations.send.mockRejectedValueOnce(new Error("Cost Explorer error"));
    await expect(accountComplianceCheckHandler({}, ctx)).rejects.toThrow();
  });
});
