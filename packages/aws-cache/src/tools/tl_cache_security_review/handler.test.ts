import { describe, it, expect, vi, afterEach } from "vitest";
import { cacheSecurityReviewHandler } from "./handler.js";

vi.mock("@aws-sdk/client-elasticache", () => ({
  ElastiCacheClient: vi.fn(function() {}),
  DescribeCacheClustersCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { elasticache: { send: vi.fn() }, redshift: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("cacheSecurityReviewHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns security findings", async () => {
    const ctx = makeCtx();
    ctx.provider.elasticache.send.mockResolvedValueOnce({
      CacheClusters: [
        { CacheClusterId: "redis-prod", Engine: "redis", EngineVersion: "7.0", TransitEncryptionEnabled: true, AtRestEncryptionEnabled: true, AuthTokenEnabled: true, AutoMinorVersionUpgrade: true },
        { CacheClusterId: "redis-dev", Engine: "redis", EngineVersion: "5.0", TransitEncryptionEnabled: false, AtRestEncryptionEnabled: false, AuthTokenEnabled: false, AutoMinorVersionUpgrade: false },
      ],
    });
    const result = await cacheSecurityReviewHandler({}, ctx);
    expect(result.content).toContain("Security Review");
    expect(result.content).toContain("redis-dev");
    expect(result.content).toContain("HIGH");
  });

  it("throws noDataError when no clusters", async () => {
    const ctx = makeCtx();
    ctx.provider.elasticache.send.mockResolvedValueOnce({ CacheClusters: [] });
    await expect(cacheSecurityReviewHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("throws when elasticache API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.elasticache.send.mockRejectedValueOnce(new Error("ElastiCache error"));
    await expect(cacheSecurityReviewHandler({}, ctx)).rejects.toThrow();
  });
});
