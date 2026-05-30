import { describe, it, expect, vi, afterEach } from "vitest";
import { modelEvaluationResultsHandler } from "./handler.js";

vi.mock("@aws-sdk/client-bedrock", () => ({
  BedrockClient: vi.fn(function() {}),
  ListEvaluationJobsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { bedrock: { send: vi.fn() }, bedrockAgent: { send: vi.fn() } }, user: { id: "test", plan: "enterprise" } } as any;
}

describe("modelEvaluationResultsHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns evaluation jobs", async () => {
    const ctx = makeCtx();
    ctx.provider.bedrock.send.mockResolvedValueOnce({
      jobSummaries: [
        { jobName: "eval-claude", status: "Completed", evaluationTaskTypes: ["TextGeneration"], creationTime: new Date("2026-01-15") },
        { jobName: "eval-titan", status: "InProgress", evaluationTaskTypes: ["Classification"], creationTime: new Date("2026-01-20") },
      ],
    });
    const result = await modelEvaluationResultsHandler({}, ctx);
    expect(result.content).toContain("Model Evaluation Results");
    expect(result.content).toContain("eval-claude");
    expect(result.content).toContain("Completed");
  });

  it("throws noDataError when no jobs", async () => {
    const ctx = makeCtx();
    ctx.provider.bedrock.send.mockResolvedValueOnce({ jobSummaries: [] });
    await expect(modelEvaluationResultsHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("throws when bedrock API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.bedrock.send.mockRejectedValueOnce(new Error("Bedrock API error"));
    await expect(modelEvaluationResultsHandler({}, ctx)).rejects.toThrow();
  });
});
