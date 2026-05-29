import { describe, it, expect, vi, afterEach } from "vitest";
import { functionConfigInspectorHandler } from "./handler.js";

vi.mock("@aws-sdk/client-lambda", () => ({
  LambdaClient: vi.fn(function() {}),
  GetFunctionCommand: vi.fn(function() {}),
  GetFunctionConfigurationCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { lambda: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("functionConfigInspectorHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns detailed config for a function", async () => {
    const ctx = makeCtx();
    const config = {
      FunctionName: "my-func", FunctionArn: "arn:aws:lambda:us-east-1:123:function:my-func",
      Runtime: "python3.12", Handler: "index.handler", MemorySize: 256, Timeout: 30,
      Architectures: ["arm64"], PackageType: "Zip", CodeSize: 5120, State: "Active",
      TracingConfig: { Mode: "Active" },
      Environment: { Variables: { DB_HOST: "xxx", API_KEY: "yyy" } },
      Layers: [{ Arn: "arn:aws:lambda:us-east-1:123:layer:utils:1", CodeSize: 1024 }],
    };
    ctx.provider.lambda.send
      .mockResolvedValueOnce({ Configuration: config, Tags: { env: "prod" } })
      .mockResolvedValueOnce(config);

    const result = await functionConfigInspectorHandler({ function_name: "my-func" }, ctx);

    expect(result.content).toContain("my-func");
    expect(result.content).toContain("python3.12");
    expect(result.content).toContain("DB_HOST");
    expect(result.content).toContain("API_KEY");
    expect(result.content).not.toContain("xxx"); // values should not appear
    expect(result.content).toContain("Active");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws on missing function_name", async () => {
    const ctx = makeCtx();
    await expect(functionConfigInspectorHandler({}, ctx)).rejects.toThrow();
  });

  it("throws noDataError when function not found", async () => {
    const ctx = makeCtx();
    const err = new Error("Not found");
    err.name = "ResourceNotFoundException";
    ctx.provider.lambda.send.mockRejectedValueOnce(err);

    await expect(functionConfigInspectorHandler({ function_name: "nope" }, ctx)).rejects.toThrow("No data found");
  });
});
