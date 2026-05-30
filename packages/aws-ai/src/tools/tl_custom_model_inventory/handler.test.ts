import { describe, it, expect, vi, afterEach } from "vitest";
import { customModelInventoryHandler } from "./handler.js";

vi.mock("@aws-sdk/client-bedrock", () => ({
  BedrockClient: vi.fn(function() {}),
  ListCustomModelsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { bedrock: { send: vi.fn() }, bedrockAgent: { send: vi.fn() } }, user: { id: "test", plan: "enterprise" } } as any;
}

describe("customModelInventoryHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns custom models", async () => {
    const ctx = makeCtx();
    ctx.provider.bedrock.send.mockResolvedValueOnce({
      modelSummaries: [
        { modelName: "my-fine-tuned", modelArn: "arn:aws:bedrock:us-east-1:123:custom-model/my-fine-tuned", baseModelName: "amazon.titan-text-express", customizationType: "FINE_TUNING", creationTime: new Date("2026-01-15") },
      ],
    });
    const result = await customModelInventoryHandler({}, ctx);
    expect(result.content).toContain("Custom Model Inventory");
    expect(result.content).toContain("my-fine-tuned");
  });

  it("throws noDataError when no custom models", async () => {
    const ctx = makeCtx();
    ctx.provider.bedrock.send.mockResolvedValueOnce({ modelSummaries: [] });
    await expect(customModelInventoryHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("throws when bedrock API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.bedrock.send.mockRejectedValueOnce(new Error("Bedrock API error"));
    await expect(customModelInventoryHandler({}, ctx)).rejects.toThrow();
  });
});
