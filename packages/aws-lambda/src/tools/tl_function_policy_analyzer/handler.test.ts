import { describe, it, expect, vi, afterEach } from "vitest";
import { functionPolicyAnalyzerHandler } from "./handler.js";

vi.mock("@aws-sdk/client-lambda", () => ({
  LambdaClient: vi.fn(function() {}),
  GetPolicyCommand: vi.fn(function() {}),
  GetFunctionCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { lambda: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("functionPolicyAnalyzerHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("analyzes policy with risk assessment", async () => {
    const ctx = makeCtx();
    const policy = JSON.stringify({
      Statement: [
        { Sid: "AllowAPIGateway", Effect: "Allow", Principal: { Service: "apigateway.amazonaws.com" }, Action: "lambda:InvokeFunction", Condition: { ArnLike: { "AWS:SourceArn": "arn:aws:execute-api:*:*:*" } } },
        { Sid: "PublicAccess", Effect: "Allow", Principal: "*", Action: "lambda:InvokeFunction" },
      ],
    });
    ctx.provider.lambda.send
      .mockResolvedValueOnce({ Policy: policy })
      .mockResolvedValueOnce({ Configuration: { FunctionName: "my-func" } });

    const result = await functionPolicyAnalyzerHandler({ function_name: "my-func" }, ctx);
    expect(result.content).toContain("AllowAPIGateway");
    expect(result.content).toContain("PublicAccess");
    expect(result.content).toContain("CRITICAL");
    expect(result.hints.some(h => h.includes("CRITICAL"))).toBe(true);
  });

  it("handles no policy (ResourceNotFoundException)", async () => {
    const ctx = makeCtx();
    const err = new Error("Not found");
    err.name = "ResourceNotFoundException";
    ctx.provider.lambda.send
      .mockRejectedValueOnce(err)
      .mockResolvedValueOnce({ Configuration: { FunctionName: "my-func" } });

    const result = await functionPolicyAnalyzerHandler({ function_name: "my-func" }, ctx);
    expect(result.content).toContain("No resource-based policy");
  });

  it("throws on missing function_name", async () => {
    const ctx = makeCtx();
    await expect(functionPolicyAnalyzerHandler({}, ctx)).rejects.toThrow();
  });
});
