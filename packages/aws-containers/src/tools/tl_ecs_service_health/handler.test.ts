import { describe, it, expect, vi, afterEach } from "vitest";
import { ecsServiceHealthHandler } from "./handler.js";

vi.mock("@aws-sdk/client-ecs", () => ({
  ECSClient: vi.fn(function() {}),
  DescribeClustersCommand: vi.fn(function() {}),
  ListServicesCommand: vi.fn(function() {}),
  DescribeServicesCommand: vi.fn(function() {}),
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

describe("ecsServiceHealthHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns service health for a cluster", async () => {
    const ctx = makeCtx();
    ctx.provider.ecs.send
      .mockResolvedValueOnce({ clusters: [{ clusterName: "prod", status: "ACTIVE", runningTasksCount: 10, pendingTasksCount: 0 }] })
      .mockResolvedValueOnce({ serviceArns: ["arn:svc1"] })
      .mockResolvedValueOnce({
        services: [{
          serviceName: "api", status: "ACTIVE", desiredCount: 3, runningCount: 3, pendingCount: 0,
          launchType: "FARGATE", taskDefinition: "arn:aws:ecs:us-east-1:123:task-definition/api:5",
          deployments: [{ status: "PRIMARY", runningCount: 3, desiredCount: 3, rolloutState: "COMPLETED" }],
          events: [],
        }],
      });

    const result = await ecsServiceHealthHandler({ cluster: "prod" }, ctx);
    expect(result.content).toContain("prod");
    expect(result.content).toContain("api");
    expect(result.content).toContain("FARGATE");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws on missing cluster", async () => {
    const ctx = makeCtx();
    await expect(ecsServiceHealthHandler({}, ctx)).rejects.toThrow();
  });

  it("shows health warnings when running < desired", async () => {
    const ctx = makeCtx();
    ctx.provider.ecs.send
      .mockResolvedValueOnce({ clusters: [{ clusterName: "prod", status: "ACTIVE", runningTasksCount: 5, pendingTasksCount: 2 }] })
      .mockResolvedValueOnce({ serviceArns: ["arn:svc1"] })
      .mockResolvedValueOnce({
        services: [{
          serviceName: "web", status: "ACTIVE", desiredCount: 4, runningCount: 2, pendingCount: 2,
          launchType: "FARGATE", taskDefinition: "arn:task/web:1",
          deployments: [{ status: "PRIMARY", runningCount: 2, desiredCount: 4 }],
          events: [{ message: "task failed to start" }],
        }],
      });

    const result = await ecsServiceHealthHandler({ cluster: "prod" }, ctx);
    expect(result.content).toContain("Health Warnings");
    expect(result.content).toContain("2/4 running");
    expect(result.hints.some(h => h.includes("WARNING"))).toBe(true);
  });

  it("shows active deployments", async () => {
    const ctx = makeCtx();
    ctx.provider.ecs.send
      .mockResolvedValueOnce({ clusters: [{ clusterName: "prod", status: "ACTIVE", runningTasksCount: 8, pendingTasksCount: 0 }] })
      .mockResolvedValueOnce({ serviceArns: ["arn:svc1"] })
      .mockResolvedValueOnce({
        services: [{
          serviceName: "api", status: "ACTIVE", desiredCount: 3, runningCount: 3, pendingCount: 0,
          launchType: "FARGATE", taskDefinition: "arn:task/api:6",
          deployments: [
            { status: "PRIMARY", runningCount: 2, desiredCount: 3, rolloutState: "IN_PROGRESS" },
            { status: "ACTIVE", runningCount: 1, desiredCount: 0, rolloutState: "COMPLETED" },
          ],
          events: [],
        }],
      });

    const result = await ecsServiceHealthHandler({ cluster: "prod" }, ctx);
    expect(result.content).toContain("Active Deployments");
    expect(result.content).toContain("IN_PROGRESS");
  });
});
