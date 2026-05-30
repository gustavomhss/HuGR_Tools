import { describe, it, expect, vi, afterEach } from "vitest";
import { knowledgeBaseInventoryHandler } from "./handler.js";

vi.mock("@aws-sdk/client-bedrock-agent", () => ({
  BedrockAgentClient: vi.fn(function() {}),
  ListKnowledgeBasesCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { bedrock: { send: vi.fn() }, bedrockAgent: { send: vi.fn() } }, user: { id: "test", plan: "enterprise" } } as any;
}

describe("knowledgeBaseInventoryHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns knowledge bases", async () => {
    const ctx = makeCtx();
    ctx.provider.bedrockAgent.send.mockResolvedValueOnce({
      knowledgeBaseSummaries: [
        { knowledgeBaseId: "kb-abc123", name: "company-docs", status: "ACTIVE", description: "Company documentation KB", updatedAt: new Date("2026-02-01") },
      ],
    });
    const result = await knowledgeBaseInventoryHandler({}, ctx);
    expect(result.content).toContain("Knowledge Base Inventory");
    expect(result.content).toContain("company-docs");
    expect(result.content).toContain("ACTIVE");
  });

  it("throws noDataError when no KBs", async () => {
    const ctx = makeCtx();
    ctx.provider.bedrockAgent.send.mockResolvedValueOnce({ knowledgeBaseSummaries: [] });
    await expect(knowledgeBaseInventoryHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("throws when bedrockAgent API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.bedrockAgent.send.mockRejectedValueOnce(new Error("Bedrock API error"));
    await expect(knowledgeBaseInventoryHandler({}, ctx)).rejects.toThrow();
  });
});
