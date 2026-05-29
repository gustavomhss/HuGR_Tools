import { describe, it, expect, vi, afterEach } from "vitest";
import { iamRoleDetailHandler } from "./handler.js";

vi.mock("@aws-sdk/client-iam", () => ({
  IAMClient: vi.fn(function() {}),
  GetRoleCommand: vi.fn(function() {}),
  ListRolePoliciesCommand: vi.fn(function() {}),
  ListAttachedRolePoliciesCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { iam: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("iamRoleDetailHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns full role detail with trust policy", async () => {
    const ctx = makeCtx();
    ctx.provider.iam.send
      .mockResolvedValueOnce({
        Role: {
          RoleName: "lambda-exec", RoleId: "AROA1", Arn: "arn:aws:iam::123:role/lambda-exec",
          Path: "/", CreateDate: new Date("2024-01-01"), MaxSessionDuration: 3600,
          AssumeRolePolicyDocument: encodeURIComponent(JSON.stringify({
            Statement: [{ Effect: "Allow", Principal: { Service: "lambda.amazonaws.com" }, Action: "sts:AssumeRole" }],
          })),
        },
      })
      .mockResolvedValueOnce({ PolicyNames: ["inline-log-policy"] })
      .mockResolvedValueOnce({ AttachedPolicies: [{ PolicyName: "AWSLambdaBasicExecutionRole", PolicyArn: "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole" }] });

    const result = await iamRoleDetailHandler({ role_name: "lambda-exec" }, ctx);
    expect(result.content).toContain("lambda-exec");
    expect(result.content).toContain("lambda.amazonaws.com");
    expect(result.content).toContain("inline-log-policy");
    expect(result.content).toContain("AWSLambdaBasicExecutionRole");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("rejects empty role_name", async () => {
    const ctx = makeCtx();
    await expect(iamRoleDetailHandler({ role_name: "" }, ctx)).rejects.toThrow(/required|non-empty/i);
  });
});
