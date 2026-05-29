import { describe, it, expect, vi, afterEach } from "vitest";
import { functionHealthSnapshotHandler } from "./handler.js";

vi.mock("@aws-sdk/client-lambda", () => ({
  LambdaClient: vi.fn(function() {}),
  GetFunctionCommand: vi.fn(function() {}),
  GetFunctionConfigurationCommand: vi.fn(function() {}),
  GetFunctionConcurrencyCommand: vi.fn(function() {}),
  ListProvisionedConcurrencyConfigsCommand: vi.fn(function() {}),
  ListFunctionUrlConfigsCommand: vi.fn(function() {}),
  ListEventSourceMappingsCommand: vi.fn(function() {}),
  GetRuntimeManagementConfigCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return {
    provider: { lambda: { send: vi.fn() } },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("functionHealthSnapshotHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns formatted health snapshot for happy path", async () => {
    const ctx = makeCtx();
    ctx.provider.lambda.send
      .mockResolvedValueOnce({
        Configuration: {
          FunctionName: "my-func", Runtime: "python3.12", MemorySize: 256,
          Timeout: 30, State: "Active", Architectures: ["arm64"],
          PackageType: "Zip", CodeSize: 5120, LastModified: "2026-01-01",
          Handler: "index.handler", Layers: [],
        },
      })
      .mockResolvedValueOnce({
        FunctionName: "my-func", Runtime: "python3.12", MemorySize: 256,
        Timeout: 30, State: "Active", Architectures: ["arm64"],
        PackageType: "Zip", CodeSize: 5120, LastModified: "2026-01-01",
        Handler: "index.handler", Layers: [],
      })
      .mockResolvedValueOnce({ ReservedConcurrentExecutions: 100 })
      .mockResolvedValueOnce({ ProvisionedConcurrencyConfigs: [] })
      .mockResolvedValueOnce({ FunctionUrlConfigs: [] })
      .mockResolvedValueOnce({ EventSourceMappings: [] })
      .mockResolvedValueOnce({ UpdateRuntimeOn: "Auto" });

    const result = await functionHealthSnapshotHandler({ function_name: "my-func" }, ctx);

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("my-func");
    expect(result.content).toContain("python3.12");
    expect(result.content).toContain("Reserved: 100");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws on missing function_name", async () => {
    const ctx = makeCtx();
    await expect(functionHealthSnapshotHandler({}, ctx)).rejects.toThrow();
  });

  it("throws noDataError when function not found", async () => {
    const ctx = makeCtx();
    const err = new Error("Function not found");
    err.name = "ResourceNotFoundException";
    ctx.provider.lambda.send.mockRejectedValueOnce(err);

    await expect(functionHealthSnapshotHandler({ function_name: "no-such" }, ctx))
      .rejects.toThrow("No data found");
  });

  it("handles VPC and provisioned concurrency in cold start assessment", async () => {
    const ctx = makeCtx();
    ctx.provider.lambda.send
      .mockResolvedValueOnce({
        Configuration: {
          FunctionName: "vpc-func", Runtime: "java21", MemorySize: 512,
          Timeout: 60, State: "Active", Architectures: ["x86_64"],
          PackageType: "Zip", CodeSize: 1024, LastModified: "2026-01-01",
          Handler: "com.Handler", Layers: [{ Arn: "l1" }, { Arn: "l2" }, { Arn: "l3" }, { Arn: "l4" }],
          VpcConfig: { SubnetIds: ["sub-1"], SecurityGroupIds: ["sg-1"] },
        },
      })
      .mockResolvedValueOnce({
        FunctionName: "vpc-func", Runtime: "java21", MemorySize: 512,
        Timeout: 60, State: "Active", Architectures: ["x86_64"],
        PackageType: "Zip", CodeSize: 1024, LastModified: "2026-01-01",
        Handler: "com.Handler", Layers: [{ Arn: "l1" }, { Arn: "l2" }, { Arn: "l3" }, { Arn: "l4" }],
        VpcConfig: { SubnetIds: ["sub-1"], SecurityGroupIds: ["sg-1"] },
      })
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({ ProvisionedConcurrencyConfigs: [] })
      .mockResolvedValueOnce({ FunctionUrlConfigs: [] })
      .mockResolvedValueOnce({ EventSourceMappings: [] })
      .mockResolvedValueOnce({ UpdateRuntimeOn: "Auto" });

    const result = await functionHealthSnapshotHandler({ function_name: "vpc-func" }, ctx);

    expect(result.content).toContain("VPC");
    expect(result.content).toContain("HIGH");
    expect(result.content).toContain("4 layers");
  });
});
