import { describe, it, expect, vi, afterEach } from "vitest";
import { aliasTrafficAnalyzerHandler } from "./handler.js";

vi.mock("@aws-sdk/client-lambda", () => ({
  LambdaClient: vi.fn(function() {}),
  ListAliasesCommand: vi.fn(function() {}),
  ListVersionsByFunctionCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { lambda: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("aliasTrafficAnalyzerHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns alias and version info", async () => {
    const ctx = makeCtx();
    ctx.provider.lambda.send
      .mockResolvedValueOnce({
        Aliases: [
          { Name: "prod", FunctionVersion: "5", Description: "Production", RoutingConfig: { AdditionalVersionWeights: { "6": 0.1 } } },
          { Name: "staging", FunctionVersion: "6", Description: "Staging" },
        ],
      })
      .mockResolvedValueOnce({
        Versions: [
          { Version: "$LATEST", Runtime: "python3.12", State: "Active", LastModified: "2026-01-01" },
          { Version: "6", Runtime: "python3.12", State: "Active", LastModified: "2026-01-01" },
          { Version: "5", Runtime: "python3.12", State: "Active", LastModified: "2025-12-15" },
        ],
      });

    const result = await aliasTrafficAnalyzerHandler({ function_name: "my-func" }, ctx);
    expect(result.content).toContain("prod");
    expect(result.content).toContain("staging");
    expect(result.content).toContain("Canary");
    expect(result.content).toContain("10%");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws on missing function_name", async () => {
    const ctx = makeCtx();
    await expect(aliasTrafficAnalyzerHandler({}, ctx)).rejects.toThrow();
  });

  it("handles no aliases", async () => {
    const ctx = makeCtx();
    ctx.provider.lambda.send
      .mockResolvedValueOnce({ Aliases: [] })
      .mockResolvedValueOnce({ Versions: [{ Version: "$LATEST" }] });

    const result = await aliasTrafficAnalyzerHandler({ function_name: "my-func" }, ctx);
    expect(result.content).toContain("No aliases");
  });
});
