import { describe, it, expect, vi, afterEach } from "vitest";
import { layerDependencyAuditHandler } from "./handler.js";

vi.mock("@aws-sdk/client-lambda", () => ({
  LambdaClient: vi.fn(function() {}),
  ListLayersCommand: vi.fn(function() {}),
  ListLayerVersionsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { lambda: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("layerDependencyAuditHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns formatted layer audit", async () => {
    const ctx = makeCtx();
    ctx.provider.lambda.send
      .mockResolvedValueOnce({
        Layers: [
          { LayerName: "my-layer", LatestMatchingVersion: { Version: 3, CompatibleRuntimes: ["python3.12"], CompatibleArchitectures: ["x86_64"], Description: "Shared utils" } },
        ],
      })
      .mockResolvedValueOnce({
        LayerVersions: [
          { Version: 3, Description: "v3 release", CreatedDate: "2026-01-01" },
          { Version: 2, Description: "v2 release", CreatedDate: "2025-12-01" },
        ],
      });

    const result = await layerDependencyAuditHandler({}, ctx);
    expect(result.content).toContain("my-layer");
    expect(result.content).toContain("python3.12");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws noDataError when no layers found", async () => {
    const ctx = makeCtx();
    ctx.provider.lambda.send.mockResolvedValueOnce({ Layers: [] });

    await expect(layerDependencyAuditHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
