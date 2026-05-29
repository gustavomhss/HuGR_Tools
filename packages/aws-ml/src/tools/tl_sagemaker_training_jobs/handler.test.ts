import { describe, it, expect, vi, afterEach } from "vitest";
import { sagemakerTrainingJobsHandler } from "./handler.js";

vi.mock("@aws-sdk/client-sagemaker", () => ({
  SageMakerClient: vi.fn(function () {}),
  ListTrainingJobsCommand: vi.fn(function () {}),
  DescribeTrainingJobCommand: vi.fn(function () {}),
}));

function makeCtx() {
  return {
    provider: { sagemaker: { send: vi.fn() } },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("sagemakerTrainingJobsHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns training job list with status distribution", async () => {
    const ctx = makeCtx();
    ctx.provider.sagemaker.send.mockResolvedValueOnce({
      TrainingJobSummaries: [
        { TrainingJobName: "train-1", TrainingJobStatus: "Completed", CreationTime: new Date("2026-01-01"), LastModifiedTime: new Date("2026-01-02") },
        { TrainingJobName: "train-2", TrainingJobStatus: "Completed", CreationTime: new Date("2026-01-03"), LastModifiedTime: new Date("2026-01-04") },
        { TrainingJobName: "train-3", TrainingJobStatus: "Failed", CreationTime: new Date("2026-01-05"), LastModifiedTime: new Date("2026-01-05") },
      ],
    });

    const result = await sagemakerTrainingJobsHandler({}, ctx);
    expect(result.content).toContain("train-1");
    expect(result.content).toContain("Completed: 2");
    expect(result.content).toContain("Failed: 1");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("returns detailed info for a specific training job", async () => {
    const ctx = makeCtx();
    ctx.provider.sagemaker.send.mockResolvedValueOnce({
      TrainingJobName: "my-train",
      TrainingJobStatus: "Completed",
      TrainingJobArn: "arn:aws:sagemaker:us-east-1:123:training-job/my-train",
      CreationTime: new Date("2026-01-01"),
      TrainingStartTime: new Date("2026-01-01T00:05:00Z"),
      TrainingEndTime: new Date("2026-01-01T01:05:00Z"),
      BillableTimeInSeconds: 3600,
      ResourceConfig: { InstanceType: "ml.p3.2xlarge", InstanceCount: 1, VolumeSizeInGB: 50 },
      StoppingCondition: { MaxRuntimeInSeconds: 86400 },
      AlgorithmSpecification: { TrainingImage: "123.dkr.ecr.us-east-1.amazonaws.com/my-algo:latest", TrainingInputMode: "File" },
      FinalMetricDataList: [
        { MetricName: "train:loss", Value: 0.05 },
        { MetricName: "validation:accuracy", Value: 0.95 },
      ],
      ModelArtifacts: { S3ModelArtifacts: "s3://my-bucket/output/model.tar.gz" },
    });

    const result = await sagemakerTrainingJobsHandler({ job_name: "my-train" }, ctx);
    expect(result.content).toContain("my-train");
    expect(result.content).toContain("Completed");
    expect(result.content).toContain("60 minutes");
    expect(result.content).toContain("ml.p3.2xlarge");
    expect(result.content).toContain("train:loss");
    expect(result.content).toContain("0.95");
  });

  it("throws noDataError when no training jobs found", async () => {
    const ctx = makeCtx();
    ctx.provider.sagemaker.send.mockResolvedValueOnce({ TrainingJobSummaries: [] });

    await expect(sagemakerTrainingJobsHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("shows failure reason for failed jobs", async () => {
    const ctx = makeCtx();
    ctx.provider.sagemaker.send.mockResolvedValueOnce({
      TrainingJobName: "fail-train",
      TrainingJobStatus: "Failed",
      TrainingJobArn: "arn:aws:sagemaker:us-east-1:123:training-job/fail-train",
      CreationTime: new Date("2026-01-01"),
      FailureReason: "ClientError: Out of memory",
      ResourceConfig: { InstanceType: "ml.m5.large", InstanceCount: 1, VolumeSizeInGB: 10 },
    });

    const result = await sagemakerTrainingJobsHandler({ job_name: "fail-train" }, ctx);
    expect(result.content).toContain("Failed");
    expect(result.content).toContain("Out of memory");
    expect(result.hints.some(h => h.includes("FailureReason"))).toBe(true);
  });
});
