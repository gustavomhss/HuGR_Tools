import { describe, it, expect, vi, afterEach } from "vitest";
import { cacheClusterHealthHandler } from "./handler.js";

vi.mock("@aws-sdk/client-elasticache", () => ({
  ElastiCacheClient: vi.fn(function() {}),
  DescribeCacheClustersCommand: vi.fn(function() {}),
  DescribeReplicationGroupsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { elasticache: { send: vi.fn() }, redshift: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("cacheClusterHealthHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns cluster health overview", async () => {
    const ctx = makeCtx();
    ctx.provider.elasticache.send
      .mockResolvedValueOnce({ CacheClusters: [
        { CacheClusterId: "redis-prod", Engine: "redis", CacheNodeType: "cache.r6g.large", NumCacheNodes: 3, CacheClusterStatus: "available", EngineVersion: "7.0" },
      ]})
      .mockResolvedValueOnce({ ReplicationGroups: [
        { ReplicationGroupId: "repl-prod", Description: "Production Redis", Status: "available", ClusterEnabled: true, MemberClusters: ["redis-prod"] },
      ]});
    const result = await cacheClusterHealthHandler({}, ctx);
    expect(result.content).toContain("ElastiCache Cluster Health");
    expect(result.content).toContain("redis-prod");
    expect(result.content).toContain("repl-prod");
  });

  it("throws noDataError when no clusters", async () => {
    const ctx = makeCtx();
    ctx.provider.elasticache.send
      .mockResolvedValueOnce({ CacheClusters: [] })
      .mockResolvedValueOnce({ ReplicationGroups: [] });
    await expect(cacheClusterHealthHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("throws when elasticache API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.elasticache.send.mockRejectedValueOnce(new Error("ElastiCache error"));
    await expect(cacheClusterHealthHandler({}, ctx)).rejects.toThrow();
  });
});
