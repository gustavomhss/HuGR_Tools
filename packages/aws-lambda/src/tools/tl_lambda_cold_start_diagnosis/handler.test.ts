import { describe, it, expect, vi, afterEach } from "vitest";
import { lambdaColdStartDiagnosisHandler } from "./handler.js";

vi.mock("@aws-sdk/client-lambda", () => ({
  LambdaClient: vi.fn(function() {}),
  ListFunctionsCommand: vi.fn(function() {}),
  GetAccountSettingsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { lambda: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("lambdaColdStartDiagnosisHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns risk assessment for functions", async () => {
    const ctx = makeCtx();
    ctx.provider.lambda.send
      .mockResolvedValueOnce({
        Functions: [
          { FunctionName: "fast-func", Runtime: "python3.12", MemorySize: 512, CodeSize: 1024, PackageType: "Zip" },
          { FunctionName: "slow-func", Runtime: "java21", MemorySize: 128, CodeSize: 1024, PackageType: "Image",
            VpcConfig: { SubnetIds: ["sub-1"], SecurityGroupIds: ["sg-1"] },
            Layers: [{ Arn: "l1" }, { Arn: "l2" }, { Arn: "l3" }, { Arn: "l4" }] },
        ],
      })
      .mockResolvedValueOnce({
        AccountLimit: { ConcurrentExecutions: 1000, UnreservedConcurrentExecutions: 900 },
        AccountUsage: { FunctionCount: 2, TotalCodeSize: 2048 },
      });

    const result = await lambdaColdStartDiagnosisHandler({}, ctx);

    expect(result.content).toContain("slow-func");
    expect(result.content).toContain("HIGH");
    expect(result.content).toContain("fast-func");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("filters by runtime", async () => {
    const ctx = makeCtx();
    ctx.provider.lambda.send
      .mockResolvedValueOnce({
        Functions: [
          { FunctionName: "py-func", Runtime: "python3.12", MemorySize: 256, CodeSize: 1024 },
          { FunctionName: "js-func", Runtime: "nodejs20.x", MemorySize: 256, CodeSize: 1024 },
        ],
      })
      .mockResolvedValueOnce({ AccountLimit: {}, AccountUsage: {} });

    const result = await lambdaColdStartDiagnosisHandler({ runtime_filter: "python3.12" }, ctx);

    expect(result.content).toContain("py-func");
    expect(result.content).not.toContain("js-func");
  });

  it("handles empty function list", async () => {
    const ctx = makeCtx();
    ctx.provider.lambda.send
      .mockResolvedValueOnce({ Functions: [] })
      .mockResolvedValueOnce({ AccountLimit: {}, AccountUsage: {} });

    const result = await lambdaColdStartDiagnosisHandler({}, ctx);
    expect(result.content).toContain("0 functions");
  });
});
