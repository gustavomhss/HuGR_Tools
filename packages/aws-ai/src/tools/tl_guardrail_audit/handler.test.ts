import { describe, it, expect, vi, afterEach } from "vitest";
import { guardrailAuditHandler } from "./handler.js";

vi.mock("@aws-sdk/client-bedrock", () => ({
  BedrockClient: vi.fn(function() {}),
  ListGuardrailsCommand: vi.fn(function() {}),
  GetGuardrailCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { bedrock: { send: vi.fn() }, bedrockAgent: { send: vi.fn() } }, user: { id: "test", plan: "enterprise" } } as any;
}

describe("guardrailAuditHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns guardrails with details", async () => {
    const ctx = makeCtx();
    ctx.provider.bedrock.send
      .mockResolvedValueOnce({ guardrails: [
        { id: "gr-abc123", name: "content-filter", status: "READY", version: "1", updatedAt: new Date("2026-01-10") },
      ]})
      .mockResolvedValueOnce({
        name: "content-filter",
        topicPolicy: { topics: [{ name: "violence", type: "DENY" }] },
        contentPolicy: { filters: [{ type: "SEXUAL" }] },
        wordPolicy: { managedWordListsConfig: [{ type: "PROFANITY" }], wordsConfig: [] },
      });
    const result = await guardrailAuditHandler({}, ctx);
    expect(result.content).toContain("Guardrail Audit");
    expect(result.content).toContain("content-filter");
    expect(result.content).toContain("violence");
  });

  it("throws noDataError when no guardrails", async () => {
    const ctx = makeCtx();
    ctx.provider.bedrock.send.mockResolvedValueOnce({ guardrails: [] });
    await expect(guardrailAuditHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("throws when bedrock API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.bedrock.send.mockRejectedValueOnce(new Error("Bedrock API error"));
    await expect(guardrailAuditHandler({}, ctx)).rejects.toThrow();
  });
});
