import { describe, it, expect, vi, afterEach } from "vitest";
import { functionListOverviewHandler } from "./handler.js";

vi.mock("@aws-sdk/client-lambda", () => ({
  LambdaClient: vi.fn(function() {}),
  ListFunctionsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { send: vi.fn() }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("functionListOverviewHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns function list with distribution", async () => {
    const ctx = makeCtx();
    ctx.provider.send.mockResolvedValueOnce({
      Functions: [
        { FunctionName: "func-a", Runtime: "python3.12", MemorySize: 256, Timeout: 30, CodeSize: 5120, State: "Active", Architectures: ["arm64"] },
        { FunctionName: "func-b", Runtime: "python3.12", MemorySize: 512, Timeout: 60, CodeSize: 10240, State: "Active", Architectures: ["x86_64"] },
        { FunctionName: "func-c", Runtime: "nodejs20.x", MemorySize: 128, Timeout: 15, CodeSize: 2048, State: "Active" },
      ],
    });

    const result = await functionListOverviewHandler({}, ctx);
    expect(result.content).toContain("func-a");
    expect(result.content).toContain("python3.12: 2");
    expect(result.content).toContain("nodejs20.x: 1");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws noDataError when no functions", async () => {
    const ctx = makeCtx();
    ctx.provider.send.mockResolvedValueOnce({ Functions: [] });

    await expect(functionListOverviewHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("filters by runtime", async () => {
    const ctx = makeCtx();
    ctx.provider.send.mockResolvedValueOnce({
      Functions: [
        { FunctionName: "py-func", Runtime: "python3.12", MemorySize: 256, Timeout: 30, CodeSize: 5120, State: "Active" },
        { FunctionName: "js-func", Runtime: "nodejs20.x", MemorySize: 128, Timeout: 15, CodeSize: 2048, State: "Active" },
      ],
    });

    const result = await functionListOverviewHandler({ runtime_filter: "python3.12" }, ctx);
    expect(result.content).toContain("py-func");
    expect(result.content).not.toContain("js-func");
  });
});
