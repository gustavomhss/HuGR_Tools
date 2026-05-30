import { describe, it, expect, vi, afterEach } from "vitest";
import { modelCatalogHandler } from "./handler.js";

vi.mock("@aws-sdk/client-bedrock", () => ({
  BedrockClient: vi.fn(function() {}),
  ListFoundationModelsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { bedrock: { send: vi.fn() }, bedrockAgent: { send: vi.fn() } }, user: { id: "test", plan: "enterprise" } } as any;
}

describe("modelCatalogHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns model catalog with distribution", async () => {
    const ctx = makeCtx();
    ctx.provider.bedrock.send.mockResolvedValueOnce({
      modelSummaries: [
        { modelId: "anthropic.claude-3-sonnet", modelName: "Claude 3 Sonnet", providerName: "Anthropic", inputModalities: ["TEXT"], outputModalities: ["TEXT"], customizationsSupported: [] },
        { modelId: "amazon.titan-text-express", modelName: "Titan Text Express", providerName: "Amazon", inputModalities: ["TEXT"], outputModalities: ["TEXT"], customizationsSupported: ["FINE_TUNING"] },
        { modelId: "stability.stable-diffusion-xl", modelName: "SDXL", providerName: "Stability AI", inputModalities: ["TEXT"], outputModalities: ["IMAGE"], customizationsSupported: [] },
      ],
    });
    const result = await modelCatalogHandler({}, ctx);
    expect(result.content).toContain("Bedrock Model Catalog");
    expect(result.content).toContain("Anthropic");
    expect(result.content).toContain("Claude 3 Sonnet");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws noDataError when no models", async () => {
    const ctx = makeCtx();
    ctx.provider.bedrock.send.mockResolvedValueOnce({ modelSummaries: [] });
    await expect(modelCatalogHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("throws when bedrock API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.bedrock.send.mockRejectedValueOnce(new Error("Bedrock API error"));
    await expect(modelCatalogHandler({}, ctx)).rejects.toThrow();
  });
});
