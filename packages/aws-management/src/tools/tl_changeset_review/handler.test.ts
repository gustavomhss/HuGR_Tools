import { describe, it, expect, vi, afterEach } from "vitest";
import { changesetReviewHandler } from "./handler.js";

vi.mock("@aws-sdk/client-cloudformation", () => ({
  CloudFormationClient: vi.fn(function () {}),
  ListChangeSetsCommand: vi.fn(function () {}),
  DescribeChangeSetCommand: vi.fn(function () {}),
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

describe("changesetReviewHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("lists changesets for a stack", async () => {
    const ctx = makeCtx();
    ctx.provider.cloudformation.send.mockResolvedValueOnce({
      Summaries: [
        { ChangeSetName: "deploy-v2", Status: "CREATE_COMPLETE", ExecutionStatus: "AVAILABLE", CreationTime: new Date("2026-01-10"), Description: "Version 2 deploy" },
        { ChangeSetName: "rollback-v1", Status: "CREATE_COMPLETE", ExecutionStatus: "AVAILABLE", CreationTime: new Date("2026-01-08"), Description: "Rollback to v1" },
      ],
    });

    const result = await changesetReviewHandler({ stack_name: "my-stack" }, ctx);
    expect(result.content).toContain("deploy-v2");
    expect(result.content).toContain("rollback-v1");
    expect(result.content).toContain("2");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("describes a specific changeset with changes", async () => {
    const ctx = makeCtx();
    ctx.provider.cloudformation.send.mockResolvedValueOnce({
      ChangeSetName: "deploy-v2",
      Status: "CREATE_COMPLETE",
      ExecutionStatus: "AVAILABLE",
      Description: "Add new API endpoint",
      Changes: [
        { ResourceChange: { Action: "Add", LogicalResourceId: "NewEndpoint", ResourceType: "AWS::ApiGateway::Resource", Replacement: "False", Scope: [] } },
        { ResourceChange: { Action: "Modify", LogicalResourceId: "ApiFunction", ResourceType: "AWS::Lambda::Function", Replacement: "True", Scope: ["Properties"] } },
      ],
    });

    const result = await changesetReviewHandler({ stack_name: "my-stack", changeset_name: "deploy-v2" }, ctx);
    expect(result.content).toContain("deploy-v2");
    expect(result.content).toContain("Add: 1");
    expect(result.content).toContain("Modify: 1");
    expect(result.content).toContain("REPLACEMENTS: 1");
    expect(result.content).toContain("NewEndpoint");
  });

  it("throws noDataError when no changesets found", async () => {
    const ctx = makeCtx();
    ctx.provider.cloudformation.send.mockResolvedValueOnce({ Summaries: [] });

    await expect(changesetReviewHandler({ stack_name: "my-stack" }, ctx)).rejects.toThrow("No data found");
  });

  it("throws on missing stack_name", async () => {
    const ctx = makeCtx();
    await expect(changesetReviewHandler({}, ctx)).rejects.toThrow();
  });
});
