import { describe, it, expect, vi, afterEach } from "vitest";
import { asyncInvocationConfigHandler } from "./handler.js";

vi.mock("@aws-sdk/client-lambda", () => ({
  LambdaClient: vi.fn(function() {}),
  ListFunctionsCommand: vi.fn(function() {}),
  ListFunctionEventInvokeConfigsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { lambda: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("asyncInvocationConfigHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns async config for functions", async () => {
    const ctx = makeCtx();
    ctx.provider.lambda.send
      .mockResolvedValueOnce({ Functions: [{ FunctionName: "func-a" }, { FunctionName: "func-b" }] })
      .mockResolvedValueOnce({
        FunctionEventInvokeConfigs: [{
          MaximumRetryAttempts: 1, MaximumEventAgeInSeconds: 3600,
          DestinationConfig: { OnSuccess: { Destination: "arn:aws:sqs:us-east-1:123:success-q" }, OnFailure: { Destination: "arn:aws:sqs:us-east-1:123:dlq" } },
        }],
      })
      .mockResolvedValueOnce({ FunctionEventInvokeConfigs: [] });

    const result = await asyncInvocationConfigHandler({}, ctx);
    expect(result.content).toContain("func-a");
    expect(result.content).toContain("func-b");
    expect(result.content).toContain("1.0h");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("warns about missing failure destinations", async () => {
    const ctx = makeCtx();
    ctx.provider.lambda.send
      .mockResolvedValueOnce({ Functions: [{ FunctionName: "func" }] })
      .mockResolvedValueOnce({ FunctionEventInvokeConfigs: [] });

    const result = await asyncInvocationConfigHandler({}, ctx);
    expect(result.hints.some(h => h.includes("no on-failure"))).toBe(true);
  });
});
