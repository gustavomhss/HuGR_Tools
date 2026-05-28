import { describe, it, expect, vi, afterEach } from "vitest";
import { ecsCapacityAuditHandler } from "./handler.js";

vi.mock("@aws-sdk/client-ecs", () => ({
  ECSClient: vi.fn(function() {}),
  DescribeClustersCommand: vi.fn(function() {}),
  ListContainerInstancesCommand: vi.fn(function() {}),
  DescribeContainerInstancesCommand: vi.fn(function() {}),
  DescribeCapacityProvidersCommand: vi.fn(function() {}),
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

describe("ecsCapacityAuditHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns capacity audit with instances", async () => {
    const ctx = makeCtx();
    // DescribeClusters + ListContainerInstances (Promise.allSettled)
    ctx.provider.ecs.send
      .mockResolvedValueOnce({
        clusters: [{
          clusterName: "prod", status: "ACTIVE",
          capacityProviders: ["FARGATE"],
        }],
      })
      .mockResolvedValueOnce({ containerInstanceArns: ["arn:ci/abc"] })
      // DescribeCapacityProviders
      .mockResolvedValueOnce({
        capacityProviders: [{ name: "FARGATE", status: "ACTIVE" }],
      })
      // DescribeContainerInstances
      .mockResolvedValueOnce({
        containerInstances: [{
          containerInstanceArn: "arn:ci/abc",
          ec2InstanceId: "i-123",
          status: "ACTIVE",
          agentConnected: true,
          runningTasksCount: 3,
          registeredResources: [
            { name: "CPU", integerValue: 4096 },
            { name: "MEMORY", integerValue: 8192 },
          ],
          remainingResources: [
            { name: "CPU", integerValue: 1024 },
            { name: "MEMORY", integerValue: 2048 },
          ],
        }],
      });

    const result = await ecsCapacityAuditHandler({ cluster: "prod" }, ctx);
    expect(result.content).toContain("prod");
    expect(result.content).toContain("i-123");
    expect(result.content).toContain("75%"); // CPU usage
    expect(result.content).toContain("Aggregate Utilization");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws on missing cluster", async () => {
    const ctx = makeCtx();
    await expect(ecsCapacityAuditHandler({}, ctx)).rejects.toThrow();
  });

  it("handles Fargate-only cluster (no instances)", async () => {
    const ctx = makeCtx();
    ctx.provider.ecs.send
      .mockResolvedValueOnce({
        clusters: [{ clusterName: "fargate-cluster", status: "ACTIVE", capacityProviders: ["FARGATE"] }],
      })
      .mockResolvedValueOnce({ containerInstanceArns: [] })
      .mockResolvedValueOnce({ capacityProviders: [{ name: "FARGATE", status: "ACTIVE" }] });

    const result = await ecsCapacityAuditHandler({ cluster: "fargate-cluster" }, ctx);
    expect(result.content).toContain("Fargate-only");
    expect(result.hints.some(h => h.includes("Fargate-only"))).toBe(true);
  });
});
