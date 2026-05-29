import { describe, it, expect, vi, afterEach } from "vitest";
import { rolePermissionBlastRadiusHandler } from "./handler.js";

vi.mock("@aws-sdk/client-iam", () => ({
  IAMClient: vi.fn(function() {}),
  GetRoleCommand: vi.fn(function() {}),
  ListRolePoliciesCommand: vi.fn(function() {}),
  ListAttachedRolePoliciesCommand: vi.fn(function() {}),
  GetPolicyCommand: vi.fn(function() {}),
  GetPolicyVersionCommand: vi.fn(function() {}),
  GetRolePolicyCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { iam: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("rolePermissionBlastRadiusHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("detects admin-level blast radius", async () => {
    const ctx = makeCtx();
    ctx.provider.iam.send
      .mockResolvedValueOnce({
        Role: {
          RoleName: "admin-role", AssumeRolePolicyDocument: encodeURIComponent(JSON.stringify({
            Statement: [{ Effect: "Allow", Principal: { AWS: "arn:aws:iam::123:root" }, Action: "sts:AssumeRole" }],
          })),
        },
      })
      .mockResolvedValueOnce({ PolicyNames: [] })
      .mockResolvedValueOnce({
        AttachedPolicies: [{ PolicyName: "AdministratorAccess", PolicyArn: "arn:aws:iam::aws:policy/AdministratorAccess" }],
      })
      // GetPolicy
      .mockResolvedValueOnce({ Policy: { DefaultVersionId: "v1" } })
      // GetPolicyVersion
      .mockResolvedValueOnce({
        PolicyVersion: {
          Document: encodeURIComponent(JSON.stringify({
            Statement: [{ Effect: "Allow", Action: "*", Resource: "*" }],
          })),
        },
      });

    const result = await rolePermissionBlastRadiusHandler({ role_name: "admin-role" }, ctx);
    expect(result.content).toContain("Blast Radius");
    expect(result.content).toContain("CRITICAL");
    expect(result.content).toContain("Full admin");
    expect(result.hints.some(h => h.includes("CRITICAL"))).toBe(true);
  });

  it("reports clean for minimal role", async () => {
    const ctx = makeCtx();
    ctx.provider.iam.send
      .mockResolvedValueOnce({
        Role: {
          RoleName: "minimal-role", AssumeRolePolicyDocument: encodeURIComponent(JSON.stringify({
            Statement: [{ Effect: "Allow", Principal: { Service: "lambda.amazonaws.com" }, Action: "sts:AssumeRole" }],
          })),
        },
      })
      .mockResolvedValueOnce({ PolicyNames: [] })
      .mockResolvedValueOnce({ AttachedPolicies: [] });

    const result = await rolePermissionBlastRadiusHandler({ role_name: "minimal-role" }, ctx);
    expect(result.content).toContain("No overprivilege");
  });

  it("rejects empty role_name", async () => {
    const ctx = makeCtx();
    await expect(rolePermissionBlastRadiusHandler({ role_name: "" }, ctx)).rejects.toThrow(/required|non-empty/i);
  });
});
