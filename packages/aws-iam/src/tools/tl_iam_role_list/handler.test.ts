import { describe, it, expect, vi, afterEach } from "vitest";
import { iamRoleListHandler } from "./handler.js";

vi.mock("@aws-sdk/client-iam", () => ({
  IAMClient: vi.fn(function() {}),
  ListRolesCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { iam: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("iamRoleListHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns role list with trust distribution", async () => {
    const ctx = makeCtx();
    ctx.provider.iam.send.mockResolvedValueOnce({
      Roles: [
        { RoleName: "lambda-role", RoleId: "AROA1", Path: "/service-role/", CreateDate: new Date("2024-01-01"), MaxSessionDuration: 3600, AssumeRolePolicyDocument: encodeURIComponent(JSON.stringify({ Statement: [{ Principal: { Service: "lambda.amazonaws.com" } }] })) },
        { RoleName: "ec2-role", RoleId: "AROA2", Path: "/", CreateDate: new Date("2024-02-01"), MaxSessionDuration: 7200, AssumeRolePolicyDocument: encodeURIComponent(JSON.stringify({ Statement: [{ Principal: { Service: "ec2.amazonaws.com" } }] })) },
      ],
    });

    const result = await iamRoleListHandler({}, ctx);
    expect(result.content).toContain("lambda-role");
    expect(result.content).toContain("ec2-role");
    expect(result.content).toContain("IAM Roles (2)");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws noDataError when no roles", async () => {
    const ctx = makeCtx();
    ctx.provider.iam.send.mockResolvedValueOnce({ Roles: [] });

    await expect(iamRoleListHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("paginates across multiple pages and aggregates all roles (F5 fix)", async () => {
    const ctx = makeCtx();
    ctx.provider.iam.send
      .mockResolvedValueOnce({
        Roles: [{ RoleName: "role-page1", RoleId: "AROA1", Path: "/", CreateDate: new Date("2024-01-01"), MaxSessionDuration: 3600, AssumeRolePolicyDocument: "{}" }],
        Marker: "page2-token",
      })
      .mockResolvedValueOnce({
        Roles: [{ RoleName: "role-page2", RoleId: "AROA2", Path: "/", CreateDate: new Date("2024-02-01"), MaxSessionDuration: 3600, AssumeRolePolicyDocument: "{}" }],
        Marker: undefined,
      });

    const result = await iamRoleListHandler({}, ctx);
    expect(result.content).toContain("role-page1");
    expect(result.content).toContain("role-page2");
    expect(result.content).toContain("IAM Roles (2)");
    expect(ctx.provider.iam.send).toHaveBeenCalledTimes(2);
  });

  it("HUGR_MAX_PAGES env overrides the default cap", async () => {
    const ctx = { ...makeCtx(), env: { HUGR_MAX_PAGES: "2" } };
    const role = { RoleName: "role-env", RoleId: "AROA99", Path: "/", CreateDate: new Date("2024-01-01"), MaxSessionDuration: 3600, AssumeRolePolicyDocument: "{}" };
    for (let i = 0; i < 2; i++) {
      ctx.provider.iam.send.mockResolvedValueOnce({ Roles: [role], Marker: "next-page" });
    }

    await iamRoleListHandler({}, ctx);
    expect(ctx.provider.iam.send).toHaveBeenCalledTimes(2);
  });
});
