import { describe, it, expect, vi, afterEach } from "vitest";
import { concurrencyCapacityPlannerHandler } from "./handler.js";

vi.mock("@aws-sdk/client-lambda", () => ({
  LambdaClient: vi.fn(function() {}),
  GetAccountSettingsCommand: vi.fn(function() {}),
  ListFunctionsCommand: vi.fn(function() {}),
  GetFunctionConcurrencyCommand: vi.fn(function() {}),
  ListProvisionedConcurrencyConfigsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { lambda: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("concurrencyCapacityPlannerHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns concurrency budget", async () => {
    const ctx = makeCtx();
    ctx.provider.lambda.send
      .mockResolvedValueOnce({
        AccountLimit: { ConcurrentExecutions: 1000, UnreservedConcurrentExecutions: 800 },
        AccountUsage: { FunctionCount: 2 },
      })
      .mockResolvedValueOnce({
        Functions: [{ FunctionName: "func-a" }, { FunctionName: "func-b" }],
      })
      // Reserved concurrency checks
      .mockResolvedValueOnce({ ReservedConcurrentExecutions: 100 })
      .mockResolvedValueOnce({})
      // Provisioned concurrency checks
      .mockResolvedValueOnce({ ProvisionedConcurrencyConfigs: [{ RequestedProvisionedConcurrentExecutions: 50, AvailableProvisionedConcurrentExecutions: 50, AllocatedProvisionedConcurrentExecutions: 50, Status: "READY", FunctionArn: "arn:aws:lambda:us-east-1:123:function:func-a:prod" }] })
      .mockResolvedValueOnce({ ProvisionedConcurrencyConfigs: [] });

    const result = await concurrencyCapacityPlannerHandler({}, ctx);
    expect(result.content).toContain("1000");
    expect(result.content).toContain("800");
    expect(result.content).toContain("func-a");
    expect(result.content).toContain("100");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("warns when unreserved pool is low", async () => {
    const ctx = makeCtx();
    ctx.provider.lambda.send
      .mockResolvedValueOnce({
        AccountLimit: { ConcurrentExecutions: 1000, UnreservedConcurrentExecutions: 50 },
      })
      .mockResolvedValueOnce({ Functions: [] });

    const result = await concurrencyCapacityPlannerHandler({}, ctx);
    expect(result.hints.some(h => h.includes("throttling risk"))).toBe(true);
  });
});
