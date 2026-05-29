import { describe, it, expect, vi, afterEach } from "vitest";
import { ecsClusterOverviewHandler } from "./handler.js";

vi.mock("@aws-sdk/client-ecs", () => ({
  ECSClient: vi.fn(function() {}),
  ListClustersCommand: vi.fn(function() {}),
  DescribeClustersCommand: vi.fn(function() {}),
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

describe("ecsClusterOverviewHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns cluster overview with stats", async () => {
    const ctx = makeCtx();
    ctx.provider.ecs.send
      .mockResolvedValueOnce({ clusterArns: ["arn:aws:ecs:us-east-1:123:cluster/prod"] })
      .mockResolvedValueOnce({
        clusters: [
          {
            clusterName: "prod", status: "ACTIVE",
            activeServicesCount: 5, runningTasksCount: 12,
            registeredContainerInstancesCount: 3,
            capacityProviders: ["FARGATE", "FARGATE_SPOT"],
          },
        ],
      });

    const result = await ecsClusterOverviewHandler({}, ctx);
    expect(result.content).toContain("prod");
    expect(result.content).toContain("ACTIVE");
    expect(result.content).toContain("Total Services: 5");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws noDataError when no clusters", async () => {
    const ctx = makeCtx();
    ctx.provider.ecs.send.mockResolvedValueOnce({ clusterArns: [] });

    await expect(ecsClusterOverviewHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("handles multiple clusters", async () => {
    const ctx = makeCtx();
    ctx.provider.ecs.send
      .mockResolvedValueOnce({ clusterArns: ["arn1", "arn2"] })
      .mockResolvedValueOnce({
        clusters: [
          { clusterName: "prod", status: "ACTIVE", activeServicesCount: 3, runningTasksCount: 8, registeredContainerInstancesCount: 2, capacityProviders: [] },
          { clusterName: "staging", status: "ACTIVE", activeServicesCount: 1, runningTasksCount: 2, registeredContainerInstancesCount: 0, capacityProviders: ["FARGATE"] },
        ],
      });

    const result = await ecsClusterOverviewHandler({}, ctx);
    expect(result.content).toContain("prod");
    expect(result.content).toContain("staging");
    expect(result.content).toContain("Total Services: 4");
  });

  it("paginates ListClusters via nextToken and emits truncation hint when cap hit", async () => {
    const ctx = makeCtx();
    // 10 pages each returning nextToken to trigger truncation
    for (let i = 0; i < 10; i++) {
      ctx.provider.ecs.send.mockResolvedValueOnce({ clusterArns: [`arn:pg${i}`], nextToken: "more" });
    }
    // DescribeClusters call after pagination
    ctx.provider.ecs.send.mockResolvedValueOnce({
      clusters: [{ clusterName: "cluster-pg", status: "ACTIVE", activeServicesCount: 1, runningTasksCount: 1, registeredContainerInstancesCount: 0, capacityProviders: [] }],
    });

    const result = await ecsClusterOverviewHandler({}, ctx);
    expect(ctx.provider.ecs.send).toHaveBeenCalledTimes(11);
    expect(result.hints.some(h => h.includes("truncated"))).toBe(true);
  });

  it("HUGR_MAX_PAGES env overrides the default cap", async () => {
    const ctx = { ...makeCtx(), env: { HUGR_MAX_PAGES: "2" } };
    for (let i = 0; i < 2; i++) {
      ctx.provider.ecs.send.mockResolvedValueOnce({ clusterArns: [`arn:env${i}`], nextToken: "more" });
    }
    ctx.provider.ecs.send.mockResolvedValueOnce({
      clusters: [{ clusterName: "cluster-env", status: "ACTIVE", activeServicesCount: 1, runningTasksCount: 1, registeredContainerInstancesCount: 0, capacityProviders: [] }],
    });

    await ecsClusterOverviewHandler({}, ctx);
    // 2 ListClusters pages + 1 DescribeClusters
    expect(ctx.provider.ecs.send).toHaveBeenCalledTimes(3);
  });
});
