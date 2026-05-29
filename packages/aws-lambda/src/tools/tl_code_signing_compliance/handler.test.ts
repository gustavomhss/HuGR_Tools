import { describe, it, expect, vi, afterEach } from "vitest";
import { codeSigningComplianceHandler } from "./handler.js";

vi.mock("@aws-sdk/client-lambda", () => ({
  LambdaClient: vi.fn(function() {}),
  ListCodeSigningConfigsCommand: vi.fn(function() {}),
  GetCodeSigningConfigCommand: vi.fn(function() {}),
  ListFunctionsByCodeSigningConfigCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { lambda: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("codeSigningComplianceHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns compliance report with configs", async () => {
    const ctx = makeCtx();
    ctx.provider.lambda.send
      .mockResolvedValueOnce({
        CodeSigningConfigs: [
          { CodeSigningConfigArn: "arn:aws:lambda:us-east-1:123:code-signing-config:csc-1", CodeSigningConfigId: "csc-1" },
        ],
      })
      .mockResolvedValueOnce({
        CodeSigningConfig: {
          CodeSigningConfigId: "csc-1", Description: "Prod signing",
          CodeSigningPolicies: { UntrustedArtifactOnDeployment: "Enforce" },
          AllowedPublishers: { SigningProfileVersionArns: ["arn:profile:1"] },
        },
      })
      .mockResolvedValueOnce({ FunctionArns: ["arn:func:1", "arn:func:2"] });

    const result = await codeSigningComplianceHandler({}, ctx);
    expect(result.content).toContain("csc-1");
    expect(result.content).toContain("Enforce: 1");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("handles no code signing configs", async () => {
    const ctx = makeCtx();
    ctx.provider.lambda.send.mockResolvedValueOnce({ CodeSigningConfigs: [] });

    const result = await codeSigningComplianceHandler({}, ctx);
    expect(result.content).toContain("No code signing");
  });
});
