import { describe, it, expect, vi, afterEach } from "vitest";
import { functionUrlExposureHandler } from "./handler.js";

vi.mock("@aws-sdk/client-lambda", () => ({
  LambdaClient: vi.fn(function() {}),
  ListFunctionsCommand: vi.fn(function() {}),
  ListFunctionUrlConfigsCommand: vi.fn(function() {}),
  GetFunctionUrlConfigCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { lambda: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("functionUrlExposureHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("detects public function URLs", async () => {
    const ctx = makeCtx();
    ctx.provider.lambda.send
      .mockResolvedValueOnce({ Functions: [{ FunctionName: "public-func" }, { FunctionName: "private-func" }] })
      .mockResolvedValueOnce({ FunctionUrlConfigs: [{ FunctionUrl: "https://xxx.lambda-url.us-east-1.on.aws/", AuthType: "NONE", InvokeMode: "BUFFERED" }] })
      .mockResolvedValueOnce({ FunctionUrlConfigs: [{ FunctionUrl: "https://yyy.lambda-url.us-east-1.on.aws/", AuthType: "AWS_IAM", InvokeMode: "BUFFERED" }] });

    const result = await functionUrlExposureHandler({}, ctx);
    expect(result.content).toContain("NONE (PUBLIC)");
    expect(result.content).toContain("AWS_IAM");
    expect(result.content).toContain("Public (NONE): 1");
    expect(result.hints.some(h => h.includes("CRITICAL"))).toBe(true);
  });

  it("handles no URLs", async () => {
    const ctx = makeCtx();
    ctx.provider.lambda.send
      .mockResolvedValueOnce({ Functions: [{ FunctionName: "func" }] })
      .mockResolvedValueOnce({ FunctionUrlConfigs: [] });

    const result = await functionUrlExposureHandler({}, ctx);
    expect(result.content).toContain("No function URLs");
  });

  it("checks specific function", async () => {
    const ctx = makeCtx();
    ctx.provider.lambda.send.mockResolvedValueOnce({ FunctionUrlConfigs: [{ FunctionUrl: "https://z.on.aws/", AuthType: "AWS_IAM" }] });

    const result = await functionUrlExposureHandler({ function_name: "my-func" }, ctx);
    expect(result.content).toContain("AWS_IAM");
  });
});
