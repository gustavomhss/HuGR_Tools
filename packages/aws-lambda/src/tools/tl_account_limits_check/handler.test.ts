import { describe, it, expect, vi, afterEach } from "vitest";
import { accountLimitsCheckHandler } from "./handler.js";

vi.mock("@aws-sdk/client-lambda", () => ({
  LambdaClient: vi.fn(function() {}),
  GetAccountSettingsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { lambda: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("accountLimitsCheckHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns account limits and usage", async () => {
    const ctx = makeCtx();
    ctx.provider.lambda.send.mockResolvedValueOnce({
      AccountLimit: {
        TotalCodeSize: 80_530_636_800, CodeSizeUnzipped: 262_144_000, CodeSizeZipped: 52_428_800,
        ConcurrentExecutions: 1000, UnreservedConcurrentExecutions: 800,
      },
      AccountUsage: { TotalCodeSize: 10_000_000, FunctionCount: 25 },
    });

    const result = await accountLimitsCheckHandler({}, ctx);
    expect(result.content).toContain("1000");
    expect(result.content).toContain("800");
    expect(result.content).toContain("25");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("warns when code storage is high", async () => {
    const ctx = makeCtx();
    ctx.provider.lambda.send.mockResolvedValueOnce({
      AccountLimit: {
        TotalCodeSize: 1_000_000, ConcurrentExecutions: 1000, UnreservedConcurrentExecutions: 500,
        CodeSizeZipped: 52_428_800, CodeSizeUnzipped: 262_144_000,
      },
      AccountUsage: { TotalCodeSize: 900_000, FunctionCount: 10 },
    });

    const result = await accountLimitsCheckHandler({}, ctx);
    expect(result.hints.some(h => h.includes("approaching limit"))).toBe(true);
  });
});
