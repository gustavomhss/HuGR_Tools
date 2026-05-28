import { describe, it, expect, vi, afterEach } from "vitest";
import { stackInventoryHandler } from "./handler.js";

vi.mock("@aws-sdk/client-cloudformation", () => ({
  CloudFormationClient: vi.fn(function () {}),
  ListStacksCommand: vi.fn(function () {}),
  DescribeStacksCommand: vi.fn(function () {}),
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

describe("stackInventoryHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns stack list with status distribution", async () => {
    const ctx = makeCtx();
    ctx.provider.cloudformation.send
      .mockResolvedValueOnce({
        StackSummaries: [
          { StackName: "web-app", StackStatus: "CREATE_COMPLETE", CreationTimestamp: new Date("2026-01-01"), TemplateDescription: "Web application" },
          { StackName: "api-stack", StackStatus: "CREATE_COMPLETE", CreationTimestamp: new Date("2026-01-02"), TemplateDescription: "API layer" },
          { StackName: "db-stack", StackStatus: "UPDATE_ROLLBACK_COMPLETE", CreationTimestamp: new Date("2026-01-03"), TemplateDescription: "Database" },
        ],
      })
      // DescribeStacks calls for each stack
      .mockResolvedValueOnce({
        Stacks: [{ StackName: "web-app", DriftInformation: { StackDriftStatus: "IN_SYNC" }, Description: "Web application" }],
      })
      .mockResolvedValueOnce({
        Stacks: [{ StackName: "api-stack", DriftInformation: { StackDriftStatus: "DRIFTED" }, Description: "API layer" }],
      })
      .mockResolvedValueOnce({
        Stacks: [{ StackName: "db-stack", DriftInformation: { StackDriftStatus: "NOT_CHECKED" }, Description: "Database" }],
      });

    const result = await stackInventoryHandler({}, ctx);
    expect(result.content).toContain("web-app");
    expect(result.content).toContain("api-stack");
    expect(result.content).toContain("CREATE_COMPLETE: 2");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws noDataError when no stacks", async () => {
    const ctx = makeCtx();
    ctx.provider.cloudformation.send.mockResolvedValueOnce({ StackSummaries: [] });

    await expect(stackInventoryHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("filters by status", async () => {
    const ctx = makeCtx();
    ctx.provider.cloudformation.send
      .mockResolvedValueOnce({
        StackSummaries: [
          { StackName: "failed-stack", StackStatus: "DELETE_FAILED", CreationTimestamp: new Date("2026-01-01") },
        ],
      })
      .mockResolvedValueOnce({
        Stacks: [{ StackName: "failed-stack", DriftInformation: { StackDriftStatus: "NOT_CHECKED" } }],
      });

    const result = await stackInventoryHandler({ status_filter: "DELETE_FAILED" }, ctx);
    expect(result.content).toContain("failed-stack");
    expect(result.content).toContain("DELETE_FAILED");
  });
});
