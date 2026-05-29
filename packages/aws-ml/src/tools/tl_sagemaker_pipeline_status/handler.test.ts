import { describe, it, expect, vi, afterEach } from "vitest";
import { sagemakerPipelineStatusHandler } from "./handler.js";

vi.mock("@aws-sdk/client-sagemaker", () => ({
  SageMakerClient: vi.fn(function () {}),
  ListPipelinesCommand: vi.fn(function () {}),
  ListPipelineExecutionsCommand: vi.fn(function () {}),
}));

function makeCtx() {
  return {
    provider: { sagemaker: { send: vi.fn() } },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("sagemakerPipelineStatusHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns pipeline list", async () => {
    const ctx = makeCtx();
    ctx.provider.sagemaker.send.mockResolvedValueOnce({
      PipelineSummaries: [
        { PipelineName: "pipe-1", CreationTime: new Date("2026-01-01"), LastModifiedTime: new Date("2026-01-15"), LastExecutionTime: new Date("2026-01-10") },
        { PipelineName: "pipe-2", CreationTime: new Date("2026-02-01"), LastModifiedTime: new Date("2026-02-15") },
      ],
    });

    const result = await sagemakerPipelineStatusHandler({}, ctx);
    expect(result.content).toContain("pipe-1");
    expect(result.content).toContain("pipe-2");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("returns execution history for a specific pipeline", async () => {
    const ctx = makeCtx();
    ctx.provider.sagemaker.send.mockResolvedValueOnce({
      PipelineExecutionSummaries: [
        { PipelineExecutionArn: "arn:aws:sagemaker:us-east-1:123:pipeline/pipe-1/execution/exec-1", PipelineExecutionStatus: "Succeeded", StartTime: new Date("2026-01-10") },
        { PipelineExecutionArn: "arn:aws:sagemaker:us-east-1:123:pipeline/pipe-1/execution/exec-2", PipelineExecutionStatus: "Failed", StartTime: new Date("2026-01-11") },
        { PipelineExecutionArn: "arn:aws:sagemaker:us-east-1:123:pipeline/pipe-1/execution/exec-3", PipelineExecutionStatus: "Succeeded", StartTime: new Date("2026-01-12") },
      ],
    });

    const result = await sagemakerPipelineStatusHandler({ pipeline_name: "pipe-1" }, ctx);
    expect(result.content).toContain("pipe-1");
    expect(result.content).toContain("Succeeded: 2");
    expect(result.content).toContain("Failed: 1");
    expect(result.content).toContain("33.3%");
  });

  it("throws noDataError when no pipelines found", async () => {
    const ctx = makeCtx();
    ctx.provider.sagemaker.send.mockResolvedValueOnce({ PipelineSummaries: [] });

    await expect(sagemakerPipelineStatusHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("throws noDataError when no executions found", async () => {
    const ctx = makeCtx();
    ctx.provider.sagemaker.send.mockResolvedValueOnce({ PipelineExecutionSummaries: [] });

    await expect(sagemakerPipelineStatusHandler({ pipeline_name: "empty-pipe" }, ctx)).rejects.toThrow("No data found");
  });

  it("detects high failure rate and generates hints", async () => {
    const ctx = makeCtx();
    ctx.provider.sagemaker.send.mockResolvedValueOnce({
      PipelineExecutionSummaries: [
        { PipelineExecutionArn: "arn:aws:sagemaker:us-east-1:123:pipeline/p/execution/e1", PipelineExecutionStatus: "Failed", StartTime: new Date("2026-01-10") },
        { PipelineExecutionArn: "arn:aws:sagemaker:us-east-1:123:pipeline/p/execution/e2", PipelineExecutionStatus: "Failed", StartTime: new Date("2026-01-11") },
      ],
    });

    const result = await sagemakerPipelineStatusHandler({ pipeline_name: "fail-pipe" }, ctx);
    expect(result.content).toContain("100.0%");
    expect(result.hints.some(h => h.includes("failed"))).toBe(true);
  });
});
