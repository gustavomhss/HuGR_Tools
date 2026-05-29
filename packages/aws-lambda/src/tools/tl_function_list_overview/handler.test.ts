import { describe, it, expect, vi, afterEach } from "vitest";
import { functionListOverviewHandler } from "./handler.js";

vi.mock("@aws-sdk/client-lambda", () => ({
  LambdaClient: vi.fn(function() {}),
  ListFunctionsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { lambda: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("functionListOverviewHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns function list with distribution", async () => {
    const ctx = makeCtx();
    ctx.provider.lambda.send.mockResolvedValueOnce({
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
    ctx.provider.lambda.send.mockResolvedValueOnce({ Functions: [] });

    await expect(functionListOverviewHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("filters by runtime", async () => {
    const ctx = makeCtx();
    ctx.provider.lambda.send.mockResolvedValueOnce({
      Functions: [
        { FunctionName: "py-func", Runtime: "python3.12", MemorySize: 256, Timeout: 30, CodeSize: 5120, State: "Active" },
        { FunctionName: "js-func", Runtime: "nodejs20.x", MemorySize: 128, Timeout: 15, CodeSize: 2048, State: "Active" },
      ],
    });

    const result = await functionListOverviewHandler({ runtime_filter: "python3.12" }, ctx);
    expect(result.content).toContain("py-func");
    expect(result.content).not.toContain("js-func");
  });

  it("paginates across multiple pages and aggregates all functions (F5 fix)", async () => {
    const ctx = makeCtx();
    ctx.provider.lambda.send
      .mockResolvedValueOnce({
        Functions: [{ FunctionName: "func-page1", Runtime: "python3.12", MemorySize: 128, Timeout: 15, CodeSize: 1024, State: "Active" }],
        NextMarker: "page2-marker",
      })
      .mockResolvedValueOnce({
        Functions: [{ FunctionName: "func-page2", Runtime: "nodejs20.x", MemorySize: 256, Timeout: 30, CodeSize: 2048, State: "Active" }],
        NextMarker: undefined,
      });

    const result = await functionListOverviewHandler({}, ctx);
    expect(result.content).toContain("func-page1");
    expect(result.content).toContain("func-page2");
    expect(ctx.provider.lambda.send).toHaveBeenCalledTimes(2);
  });

  it("HUGR_MAX_PAGES env overrides the default cap", async () => {
    const ctx = { ...makeCtx(), env: { HUGR_MAX_PAGES: "2" } };
    for (let i = 0; i < 2; i++) {
      ctx.provider.lambda.send.mockResolvedValueOnce({
        Functions: [{ FunctionName: `func-env-${i}`, Runtime: "python3.12", MemorySize: 128, Timeout: 15, CodeSize: 1024, State: "Active" }],
        NextMarker: "more",
      });
    }

    await functionListOverviewHandler({}, ctx);
    expect(ctx.provider.lambda.send).toHaveBeenCalledTimes(2);
  });
});
