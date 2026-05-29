import { describe, it, expect, vi, afterEach } from "vitest";
import { lambdaSecurityPostureHandler } from "./handler.js";

vi.mock("@aws-sdk/client-lambda", () => ({
  LambdaClient: vi.fn(function() {}),
  ListFunctionsCommand: vi.fn(function() {}),
  GetFunctionCodeSigningConfigCommand: vi.fn(function() {}),
  ListFunctionUrlConfigsCommand: vi.fn(function() {}),
  GetRuntimeManagementConfigCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { lambda: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("lambdaSecurityPostureHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns security posture with findings", async () => {
    const ctx = makeCtx();
    ctx.provider.lambda.send
      .mockResolvedValueOnce({
        Functions: [
          { FunctionName: "secure-func", Runtime: "python3.12" },
          { FunctionName: "insecure-func", Runtime: "python2.7" },
        ],
      })
      // secure-func checks
      .mockResolvedValueOnce({ CodeSigningConfigArn: "arn:aws:lambda:us-east-1:123:code-signing-config:csc-1" })
      .mockResolvedValueOnce({ FunctionUrlConfigs: [] })
      .mockResolvedValueOnce({ UpdateRuntimeOn: "Auto" })
      // insecure-func checks
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({ FunctionUrlConfigs: [{ AuthType: "NONE", FunctionUrl: "https://xxx.lambda-url.us-east-1.on.aws/" }] })
      .mockResolvedValueOnce({ UpdateRuntimeOn: "Manual" });

    const result = await lambdaSecurityPostureHandler({}, ctx);
    expect(result.content).toContain("Security Posture");
    expect(result.content).toContain("CRITICAL");
    expect(result.content).toContain("python2.7");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws noDataError when no functions", async () => {
    const ctx = makeCtx();
    ctx.provider.lambda.send.mockResolvedValueOnce({ Functions: [] });

    await expect(lambdaSecurityPostureHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
