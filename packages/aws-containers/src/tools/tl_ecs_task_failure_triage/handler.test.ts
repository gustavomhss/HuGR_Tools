import { describe, it, expect, vi, afterEach } from "vitest";
import { ecsTaskFailureTriageHandler } from "./handler.js";

vi.mock("@aws-sdk/client-ecs", () => ({
  ECSClient: vi.fn(function() {}),
  ListTasksCommand: vi.fn(function() {}),
  DescribeTasksCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return {
    provider: {
      ecs: { send: vi.fn() },
      eks: { send: vi.fn() },
    },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("ecsTaskFailureTriageHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns failed tasks with patterns", async () => {
    const ctx = makeCtx();
    ctx.provider.ecs.send
      .mockResolvedValueOnce({ taskArns: ["arn:task/abc123"] })
      .mockResolvedValueOnce({
        tasks: [{
          taskArn: "arn:aws:ecs:us-east-1:123:task/prod/abc123",
          taskDefinitionArn: "arn:aws:ecs:us-east-1:123:task-definition/api:5",
          stoppedReason: "Essential container in task exited",
          stopCode: "EssentialContainerExited",
          stoppedAt: new Date("2026-01-15T10:00:00Z"),
          containers: [
            { name: "app", exitCode: 1, reason: "exit" },
            { name: "sidecar", exitCode: 0 },
          ],
        }],
      });

    const result = await ecsTaskFailureTriageHandler({ cluster: "prod" }, ctx);
    expect(result.content).toContain("abc123");
    expect(result.content).toContain("Essential container");
    expect(result.content).toContain("app:exit=1");
    expect(result.content).toContain("Failure Patterns");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws on missing cluster", async () => {
    const ctx = makeCtx();
    await expect(ecsTaskFailureTriageHandler({}, ctx)).rejects.toThrow();
  });

  it("throws noDataError when no stopped tasks", async () => {
    const ctx = makeCtx();
    ctx.provider.ecs.send.mockResolvedValueOnce({ taskArns: [] });

    await expect(ecsTaskFailureTriageHandler({ cluster: "prod" }, ctx)).rejects.toThrow("No data found");
  });

  it("detects OOM pattern", async () => {
    const ctx = makeCtx();
    ctx.provider.ecs.send
      .mockResolvedValueOnce({ taskArns: ["arn:task/oom1"] })
      .mockResolvedValueOnce({
        tasks: [{
          taskArn: "arn:task/oom1",
          taskDefinitionArn: "arn:task-def/api:5",
          stoppedReason: "OutOfMemoryError: Container killed due to memory",
          stopCode: "TaskFailedToStart",
          stoppedAt: new Date("2026-01-15T10:00:00Z"),
          containers: [{ name: "app", exitCode: 137 }],
        }],
      });

    const result = await ecsTaskFailureTriageHandler({ cluster: "prod" }, ctx);
    expect(result.hints.some(h => h.includes("OOM"))).toBe(true);
  });
});
