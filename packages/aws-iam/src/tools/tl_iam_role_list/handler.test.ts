import { describe, it, expect, vi, afterEach } from "vitest";
import { iamRoleListHandler } from "./handler.js";

vi.mock("@aws-sdk/client-iam", () => ({
  IAMClient: vi.fn(function() {}),
  ListRolesCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { send: vi.fn() }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("iamRoleListHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns role list with trust distribution", async () => {
    const ctx = makeCtx();
    ctx.provider.send.mockResolvedValueOnce({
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
    ctx.provider.send.mockResolvedValueOnce({ Roles: [] });

    await expect(iamRoleListHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
