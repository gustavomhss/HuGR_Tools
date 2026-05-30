import { describe, it, expect, vi, afterEach } from "vitest";
import { cacheParameterAuditHandler } from "./handler.js";

vi.mock("@aws-sdk/client-elasticache", () => ({
  ElastiCacheClient: vi.fn(function() {}),
  DescribeCacheParameterGroupsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { elasticache: { send: vi.fn() }, redshift: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("cacheParameterAuditHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns parameter groups", async () => {
    const ctx = makeCtx();
    ctx.provider.elasticache.send.mockResolvedValueOnce({
      CacheParameterGroups: [
        { CacheParameterGroupName: "default.redis7", CacheParameterGroupFamily: "redis7", Description: "Default for Redis 7", IsGlobal: false },
        { CacheParameterGroupName: "custom-prod", CacheParameterGroupFamily: "redis7", Description: "Production config", IsGlobal: false },
      ],
    });
    const result = await cacheParameterAuditHandler({}, ctx);
    expect(result.content).toContain("Cache Parameter Group Audit");
    expect(result.content).toContain("custom-prod");
  });

  it("throws noDataError when no groups", async () => {
    const ctx = makeCtx();
    ctx.provider.elasticache.send.mockResolvedValueOnce({ CacheParameterGroups: [] });
    await expect(cacheParameterAuditHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("throws when elasticache API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.elasticache.send.mockRejectedValueOnce(new Error("ElastiCache error"));
    await expect(cacheParameterAuditHandler({}, ctx)).rejects.toThrow();
  });
});
