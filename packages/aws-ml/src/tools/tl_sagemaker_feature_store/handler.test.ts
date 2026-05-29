import { describe, it, expect, vi, afterEach } from "vitest";
import { sagemakerFeatureStoreHandler } from "./handler.js";

vi.mock("@aws-sdk/client-sagemaker", () => ({
  SageMakerClient: vi.fn(function () {}),
  ListFeatureGroupsCommand: vi.fn(function () {}),
  DescribeFeatureGroupCommand: vi.fn(function () {}),
}));

function makeCtx() {
  return {
    provider: { sagemaker: { send: vi.fn() } },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("sagemakerFeatureStoreHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns feature group list with status distribution", async () => {
    const ctx = makeCtx();
    ctx.provider.sagemaker.send.mockResolvedValueOnce({
      FeatureGroupSummaries: [
        { FeatureGroupName: "fg-1", FeatureGroupStatus: "Created", CreationTime: new Date("2026-01-01"), OnlineStoreConfig: {}, OfflineStoreConfig: {} },
        { FeatureGroupName: "fg-2", FeatureGroupStatus: "Created", CreationTime: new Date("2026-02-01"), OnlineStoreConfig: {} },
        { FeatureGroupName: "fg-3", FeatureGroupStatus: "CreateFailed", CreationTime: new Date("2026-03-01") },
      ],
    });

    const result = await sagemakerFeatureStoreHandler({}, ctx);
    expect(result.content).toContain("fg-1");
    expect(result.content).toContain("Created: 2");
  });

  it("returns detailed info for a specific feature group", async () => {
    const ctx = makeCtx();
    ctx.provider.sagemaker.send.mockResolvedValueOnce({
      FeatureGroupName: "my-features",
      FeatureGroupStatus: "Created",
      FeatureGroupArn: "arn:aws:sagemaker:us-east-1:123:feature-group/my-features",
      CreationTime: new Date("2026-01-01"),
      RecordIdentifierFeatureName: "user_id",
      EventTimeFeatureName: "event_time",
      FeatureDefinitions: [
        { FeatureName: "user_id", FeatureType: "String" },
        { FeatureName: "event_time", FeatureType: "String" },
        { FeatureName: "age", FeatureType: "Integral" },
        { FeatureName: "score", FeatureType: "Fractional" },
      ],
      OnlineStoreConfig: { SecurityConfig: { KmsKeyId: "my-key" } },
      OfflineStoreConfig: {
        S3StorageConfig: { S3Uri: "s3://my-bucket/features" },
        DataCatalogConfig: { TableName: "my_features" },
      },
      OfflineStoreStatus: { Status: "Active" },
    });

    const result = await sagemakerFeatureStoreHandler({ feature_group_name: "my-features" }, ctx);
    expect(result.content).toContain("my-features");
    expect(result.content).toContain("user_id");
    expect(result.content).toContain("Integral");
    expect(result.content).toContain("KMS encrypted");
    expect(result.content).toContain("s3://my-bucket/features");
    expect(result.content).toContain("AWS Glue Data Catalog");
  });

  it("throws noDataError when no feature groups found", async () => {
    const ctx = makeCtx();
    ctx.provider.sagemaker.send.mockResolvedValueOnce({ FeatureGroupSummaries: [] });

    await expect(sagemakerFeatureStoreHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("handles feature group with no online/offline store", async () => {
    const ctx = makeCtx();
    ctx.provider.sagemaker.send.mockResolvedValueOnce({
      FeatureGroupName: "basic-fg",
      FeatureGroupStatus: "Created",
      FeatureGroupArn: "arn:aws:sagemaker:us-east-1:123:feature-group/basic-fg",
      CreationTime: new Date("2026-01-01"),
      RecordIdentifierFeatureName: "id",
      EventTimeFeatureName: "ts",
      FeatureDefinitions: [
        { FeatureName: "id", FeatureType: "String" },
        { FeatureName: "ts", FeatureType: "String" },
      ],
    });

    const result = await sagemakerFeatureStoreHandler({ feature_group_name: "basic-fg" }, ctx);
    expect(result.content).toContain("basic-fg");
    expect(result.content).toContain("Enabled: false");
  });
});
