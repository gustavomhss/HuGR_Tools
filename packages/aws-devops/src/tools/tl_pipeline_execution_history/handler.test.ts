import { describe, it, expect, vi, afterEach } from "vitest";
import { pipelineExecutionHistoryHandler } from "./handler.js";
vi.mock("@aws-sdk/client-codepipeline", () => ({ CodePipelineClient: vi.fn(function() {}), ListPipelineExecutionsCommand: vi.fn(function() {}) }));
function makeCtx() { return { provider: { codepipeline: { send: vi.fn() }, codebuild: { send: vi.fn() }, ecr: { send: vi.fn() }, ssm: { send: vi.fn() }, autoscaling: { send: vi.fn() }, xray: { send: vi.fn() } }, user: { id: "t", tier: "enterprise" } } as any; }
describe("pipelineExecutionHistoryHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("returns execution history", async () => {
    const ctx = makeCtx();
    ctx.provider.codepipeline.send.mockResolvedValueOnce({ pipelineExecutionSummaries: [{ pipelineExecutionId: "exec-123", status: "Succeeded", trigger: { triggerType: "Webhook" } }] });
    const r = await pipelineExecutionHistoryHandler({ pipeline_name: "test" }, ctx);
    expect(r.content).toContain("exec-123");
    expect(r.content).toContain("Succeeded");
    expect(r.content).toContain("Webhook");
  });
  it("throws on missing pipeline_name", async () => {
    await expect(pipelineExecutionHistoryHandler({}, makeCtx())).rejects.toThrow();
  });

  it("throws when codepipeline API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.codepipeline.send.mockRejectedValueOnce(new Error("DevOps API error"));
    await expect(pipelineExecutionHistoryHandler({ pipeline_name: "test" }, ctx)).rejects.toThrow();
  });
});
