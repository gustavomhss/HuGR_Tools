import { describe, it, expect, vi, afterEach } from "vitest";
import { stackDriftDetectionHandler } from "./handler.js";

vi.mock("@aws-sdk/client-cloudformation", () => ({
  CloudFormationClient: vi.fn(function () {}),
  DetectStackDriftCommand: vi.fn(function () {}),
  DescribeStackDriftDetectionStatusCommand: vi.fn(function () {}),
  DescribeStackResourceDriftsCommand: vi.fn(function () {}),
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

describe("stackDriftDetectionHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("detects drift and returns drifted resources", async () => {
    const ctx = makeCtx();
    ctx.provider.cloudformation.send
      // DetectStackDrift
      .mockResolvedValueOnce({ StackDriftDetectionId: "detect-123" })
      // DescribeStackDriftDetectionStatus — completed immediately
      .mockResolvedValueOnce({
        DetectionStatus: "DETECTION_COMPLETE",
        StackDriftStatus: "DRIFTED",
        DriftedStackResourceCount: 2,
        Timestamp: new Date("2026-01-15"),
      })
      // DescribeStackResourceDrifts
      .mockResolvedValueOnce({
        StackResourceDrifts: [
          {
            LogicalResourceId: "WebBucket",
            ResourceType: "AWS::S3::Bucket",
            StackResourceDriftStatus: "MODIFIED",
            PropertyDifferences: [
              { PropertyPath: "/BucketPolicy", DifferenceType: "NOT_EQUAL", ExpectedValue: "private", ActualValue: "public" },
            ],
          },
          {
            LogicalResourceId: "ApiFunction",
            ResourceType: "AWS::Lambda::Function",
            StackResourceDriftStatus: "MODIFIED",
            PropertyDifferences: [],
          },
        ],
      });

    const result = await stackDriftDetectionHandler({ stack_name: "my-stack" }, ctx);
    expect(result.content).toContain("DRIFTED");
    expect(result.content).toContain("WebBucket");
    expect(result.content).toContain("S3");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("reports IN_SYNC when no drift detected", async () => {
    const ctx = makeCtx();
    ctx.provider.cloudformation.send
      .mockResolvedValueOnce({ StackDriftDetectionId: "detect-456" })
      .mockResolvedValueOnce({
        DetectionStatus: "DETECTION_COMPLETE",
        StackDriftStatus: "IN_SYNC",
        DriftedStackResourceCount: 0,
        Timestamp: new Date("2026-01-15"),
      });

    const result = await stackDriftDetectionHandler({ stack_name: "stable-stack" }, ctx);
    expect(result.content).toContain("IN_SYNC");
    expect(result.content).toContain("Drifted Resources: 0");
  });

  it("throws on missing stack_name", async () => {
    const ctx = makeCtx();
    await expect(stackDriftDetectionHandler({}, ctx)).rejects.toThrow();
  });

  it("throws noDataError when detection ID not returned", async () => {
    const ctx = makeCtx();
    ctx.provider.cloudformation.send.mockResolvedValueOnce({});

    await expect(stackDriftDetectionHandler({ stack_name: "ghost" }, ctx)).rejects.toThrow("No data found");
  });
});
