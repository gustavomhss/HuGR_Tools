import { describe, it, expect, vi, afterEach } from "vitest";
import { stackFailureTriageHandler } from "./handler.js";

vi.mock("@aws-sdk/client-cloudformation", () => ({
  CloudFormationClient: vi.fn(function () {}),
  ListStacksCommand: vi.fn(function () {}),
  DescribeStackEventsCommand: vi.fn(function () {}),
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

describe("stackFailureTriageHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("triages a specific failed stack with root cause", async () => {
    const ctx = makeCtx();
    ctx.provider.cloudformation.send
      // DescribeStackEvents
      .mockResolvedValueOnce({
        StackEvents: [
          { Timestamp: new Date("2026-01-15T10:05:00Z"), LogicalResourceId: "my-stack", ResourceStatus: "ROLLBACK_COMPLETE", ResourceStatusReason: "The following resource(s) failed to create: [ApiFunction]" },
          { Timestamp: new Date("2026-01-15T10:03:00Z"), LogicalResourceId: "ApiFunction", ResourceType: "AWS::Lambda::Function", ResourceStatus: "CREATE_FAILED", ResourceStatusReason: "Role arn:aws:iam::123:role/missing is invalid" },
        ],
      })
      // ListStackResources
      .mockResolvedValueOnce({
        StackResourceSummaries: [
          { LogicalResourceId: "ApiFunction", ResourceType: "AWS::Lambda::Function", ResourceStatus: "CREATE_FAILED", ResourceStatusReason: "Role is invalid" },
          { LogicalResourceId: "WebBucket", ResourceType: "AWS::S3::Bucket", ResourceStatus: "CREATE_COMPLETE" },
        ],
      });

    const result = await stackFailureTriageHandler({ stack_name: "my-stack" }, ctx);
    expect(result.content).toContain("my-stack");
    expect(result.content).toContain("Root Cause");
    expect(result.content).toContain("ApiFunction");
    expect(result.content).toContain("CREATE_FAILED");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("discovers failed stacks across account when no stack_name given", async () => {
    const ctx = makeCtx();
    ctx.provider.cloudformation.send
      // ListStacks
      .mockResolvedValueOnce({
        StackSummaries: [
          { StackName: "broken-1", StackStatus: "CREATE_FAILED" },
          { StackName: "broken-2", StackStatus: "ROLLBACK_COMPLETE" },
        ],
      })
      // Events for broken-1
      .mockResolvedValueOnce({
        StackEvents: [
          { Timestamp: new Date(), LogicalResourceId: "Res1", ResourceStatus: "CREATE_FAILED", ResourceStatusReason: "Quota exceeded" },
        ],
      })
      // Resources for broken-1
      .mockResolvedValueOnce({ StackResourceSummaries: [] })
      // Events for broken-2
      .mockResolvedValueOnce({
        StackEvents: [
          { Timestamp: new Date(), LogicalResourceId: "Res2", ResourceStatus: "ROLLBACK_COMPLETE", ResourceStatusReason: "Rolled back" },
        ],
      })
      // Resources for broken-2
      .mockResolvedValueOnce({ StackResourceSummaries: [] });

    const result = await stackFailureTriageHandler({}, ctx);
    expect(result.content).toContain("broken-1");
    expect(result.content).toContain("broken-2");
    expect(result.content).toContain("2 stacks");
  });

  it("throws noDataError when no failed stacks found", async () => {
    const ctx = makeCtx();
    ctx.provider.cloudformation.send.mockResolvedValueOnce({ StackSummaries: [] });

    await expect(stackFailureTriageHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
