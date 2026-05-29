import { describe, it, expect, vi, afterEach } from "vitest";
import { layerVersionInventoryHandler } from "./handler.js";

vi.mock("@aws-sdk/client-lambda", () => ({
  LambdaClient: vi.fn(function() {}),
  ListLayerVersionsCommand: vi.fn(function() {}),
  GetLayerVersionCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { lambda: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("layerVersionInventoryHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns layer versions", async () => {
    const ctx = makeCtx();
    ctx.provider.lambda.send
      .mockResolvedValueOnce({
        LayerVersions: [
          { Version: 3, Description: "v3", CompatibleRuntimes: ["python3.12"], CreatedDate: "2026-01-01" },
          { Version: 2, Description: "v2", CompatibleRuntimes: ["python3.11"], CreatedDate: "2025-12-01" },
        ],
      })
      .mockResolvedValueOnce({ LayerArn: "arn:aws:lambda:us-east-1:123:layer:my-layer", LicenseInfo: "MIT" });

    const result = await layerVersionInventoryHandler({ layer_name: "my-layer" }, ctx);
    expect(result.content).toContain("my-layer");
    expect(result.content).toContain("v3");
    expect(result.content).toContain("python3.12");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws on missing layer_name", async () => {
    const ctx = makeCtx();
    await expect(layerVersionInventoryHandler({}, ctx)).rejects.toThrow();
  });

  it("throws noDataError when no versions", async () => {
    const ctx = makeCtx();
    ctx.provider.lambda.send.mockResolvedValueOnce({ LayerVersions: [] });

    await expect(layerVersionInventoryHandler({ layer_name: "nope" }, ctx)).rejects.toThrow("No data found");
  });
});
