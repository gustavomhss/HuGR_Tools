import { describe, it, expect, vi, afterEach } from "vitest";
import { stackResourceAuditHandler } from "./handler.js";

vi.mock("@aws-sdk/client-cloudformation", () => ({
  CloudFormationClient: vi.fn(function () {}),
  ListStackResourcesCommand: vi.fn(function () {}),
}));

function makeCtx() {
  return {
    provider: {
      cloudformation: { send: vi.fn() },
      servicecatalog: { send: vi.fn() },
      support: { send: vi.fn() },
    },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("stackResourceAuditHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns resource list with type distribution", async () => {
    const ctx = makeCtx();
    ctx.provider.cloudformation.send.mockResolvedValueOnce({
      StackResourceSummaries: [
        { LogicalResourceId: "WebBucket", PhysicalResourceId: "my-bucket-123", ResourceType: "AWS::S3::Bucket", ResourceStatus: "CREATE_COMPLETE", DriftInformation: { StackResourceDriftStatus: "IN_SYNC" } },
        { LogicalResourceId: "ApiFunction", PhysicalResourceId: "my-func-456", ResourceType: "AWS::Lambda::Function", ResourceStatus: "CREATE_COMPLETE", DriftInformation: { StackResourceDriftStatus: "MODIFIED" } },
        { LogicalResourceId: "DbTable", PhysicalResourceId: "my-table-789", ResourceType: "AWS::DynamoDB::Table", ResourceStatus: "CREATE_COMPLETE", DriftInformation: { StackResourceDriftStatus: "IN_SYNC" } },
      ],
    });

    const result = await stackResourceAuditHandler({ stack_name: "my-stack" }, ctx);
    expect(result.content).toContain("3 resources");
    expect(result.content).toContain("WebBucket");
    expect(result.content).toContain("S3::Bucket");
    expect(result.content).toContain("1 resources have drifted");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("highlights failed resources", async () => {
    const ctx = makeCtx();
    ctx.provider.cloudformation.send.mockResolvedValueOnce({
      StackResourceSummaries: [
        { LogicalResourceId: "BrokenResource", ResourceType: "AWS::EC2::Instance", ResourceStatus: "CREATE_FAILED", DriftInformation: {} },
        { LogicalResourceId: "OkResource", ResourceType: "AWS::S3::Bucket", ResourceStatus: "CREATE_COMPLETE", DriftInformation: {} },
      ],
    });

    const result = await stackResourceAuditHandler({ stack_name: "broken-stack" }, ctx);
    expect(result.content).toContain("ALERT");
    expect(result.content).toContain("1 resources in FAILED state");
  });

  it("throws on missing stack_name", async () => {
    const ctx = makeCtx();
    await expect(stackResourceAuditHandler({}, ctx)).rejects.toThrow();
  });

  it("throws noDataError when no resources", async () => {
    const ctx = makeCtx();
    ctx.provider.cloudformation.send.mockResolvedValueOnce({ StackResourceSummaries: [] });

    await expect(stackResourceAuditHandler({ stack_name: "empty" }, ctx)).rejects.toThrow("No data found");
  });
});
