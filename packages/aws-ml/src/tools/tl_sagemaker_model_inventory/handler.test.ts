import { describe, it, expect, vi, afterEach } from "vitest";
import { sagemakerModelInventoryHandler } from "./handler.js";

vi.mock("@aws-sdk/client-sagemaker", () => ({
  SageMakerClient: vi.fn(function () {}),
  ListModelsCommand: vi.fn(function () {}),
  DescribeModelCommand: vi.fn(function () {}),
}));

function makeCtx() {
  return {
    provider: { sagemaker: { send: vi.fn() } },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("sagemakerModelInventoryHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns model list", async () => {
    const ctx = makeCtx();
    ctx.provider.sagemaker.send.mockResolvedValueOnce({
      Models: [
        { ModelName: "model-a", CreationTime: new Date("2026-01-01") },
        { ModelName: "model-b", CreationTime: new Date("2026-02-01") },
      ],
    });

    const result = await sagemakerModelInventoryHandler({}, ctx);
    expect(result.content).toContain("model-a");
    expect(result.content).toContain("model-b");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("returns detailed info for a specific model", async () => {
    const ctx = makeCtx();
    ctx.provider.sagemaker.send.mockResolvedValueOnce({
      ModelName: "my-model",
      ModelArn: "arn:aws:sagemaker:us-east-1:123:model/my-model",
      CreationTime: new Date("2026-01-01"),
      ExecutionRoleArn: "arn:aws:iam::123:role/SageMakerRole",
      PrimaryContainer: {
        Image: "123.dkr.ecr.us-east-1.amazonaws.com/my-image:latest",
        ModelDataUrl: "s3://my-bucket/model.tar.gz",
        Environment: { SAGEMAKER_PROGRAM: "inference.py" },
      },
      EnableNetworkIsolation: true,
    });

    const result = await sagemakerModelInventoryHandler({ model_name: "my-model" }, ctx);
    expect(result.content).toContain("my-model");
    expect(result.content).toContain("my-image");
    expect(result.content).toContain("s3://my-bucket/model.tar.gz");
    expect(result.content).toContain("ENABLED");
  });

  it("throws noDataError when no models found", async () => {
    const ctx = makeCtx();
    ctx.provider.sagemaker.send.mockResolvedValueOnce({ Models: [] });

    await expect(sagemakerModelInventoryHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("shows inference pipeline containers", async () => {
    const ctx = makeCtx();
    ctx.provider.sagemaker.send.mockResolvedValueOnce({
      ModelName: "pipeline-model",
      ModelArn: "arn:aws:sagemaker:us-east-1:123:model/pipeline-model",
      CreationTime: new Date("2026-01-01"),
      ExecutionRoleArn: "arn:aws:iam::123:role/SageMakerRole",
      Containers: [
        { Image: "preprocess-image:latest", ModelDataUrl: "s3://bucket/preprocess.tar.gz" },
        { Image: "inference-image:latest", ModelDataUrl: "s3://bucket/model.tar.gz" },
      ],
      EnableNetworkIsolation: false,
    });

    const result = await sagemakerModelInventoryHandler({ model_name: "pipeline-model" }, ctx);
    expect(result.content).toContain("Inference Pipeline (2 containers)");
    expect(result.content).toContain("preprocess-image");
    expect(result.content).toContain("DISABLED");
  });
});
