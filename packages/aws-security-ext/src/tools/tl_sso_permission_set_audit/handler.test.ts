import { describe, it, expect, vi, afterEach } from "vitest";
import { ssoPermissionSetAuditHandler } from "./handler.js";
vi.mock("@aws-sdk/client-sso-admin", () => ({ SSOAdminClient: vi.fn(function () {}), ListInstancesCommand: vi.fn(function () {}), ListPermissionSetsCommand: vi.fn(function () {}), DescribePermissionSetCommand: vi.fn(function () {}) }));
function makeCtx() { return { provider: { detective: { send: vi.fn() }, fms: { send: vi.fn() }, macie: { send: vi.fn() }, sso: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any; }
describe("ssoPermissionSetAuditHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("auto-detects instance and returns permission sets", async () => {
    const ctx = makeCtx();
    ctx.provider.sso.send
      .mockResolvedValueOnce({ Instances: [{ InstanceArn: "arn:aws:sso:::instance/ssoins-abc123", IdentityStoreId: "d-abc" }] })
      .mockResolvedValueOnce({ PermissionSets: ["arn:aws:sso:::permissionSet/ssoins-abc123/ps-admin", "arn:aws:sso:::permissionSet/ssoins-abc123/ps-readonly"] })
      .mockResolvedValueOnce({ PermissionSet: { Name: "AdministratorAccess", PermissionSetArn: "arn:aws:sso:::permissionSet/ssoins-abc123/ps-admin", SessionDuration: "PT12H", Description: "Full admin" } })
      .mockResolvedValueOnce({ PermissionSet: { Name: "ReadOnly", PermissionSetArn: "arn:aws:sso:::permissionSet/ssoins-abc123/ps-readonly", SessionDuration: "PT1H", Description: "Read only access" } });
    const result = await ssoPermissionSetAuditHandler({}, ctx);
    expect(result.content).toContain("SSO Permission Set Audit");
    expect(result.content).toContain("AdministratorAccess");
    expect(result.content).toContain("ReadOnly");
    expect(result.content).toContain("WARNING");
    expect(result.content).toContain("session > 8h");
  });
  it("throws when no SSO instances exist", async () => {
    const ctx = makeCtx();
    ctx.provider.sso.send.mockResolvedValueOnce({ Instances: [] });
    await expect(ssoPermissionSetAuditHandler({}, ctx)).rejects.toThrow("No data found");
  });
  it("throws when no permission sets exist", async () => {
    const ctx = makeCtx();
    ctx.provider.sso.send
      .mockResolvedValueOnce({ Instances: [{ InstanceArn: "arn:test" }] })
      .mockResolvedValueOnce({ PermissionSets: [] });
    await expect(ssoPermissionSetAuditHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
