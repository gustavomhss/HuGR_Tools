import { describe, it, expect, vi, afterEach } from "vitest";
import { redshiftQueryPerformanceHandler } from "./handler.js";

vi.mock("@aws-sdk/client-redshift", () => ({
  RedshiftClient: vi.fn(function() {}),
  DescribeReservedNodesCommand: vi.fn(function() {}),
  DescribeClustersCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { elasticache: { send: vi.fn() }, redshift: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("redshiftQueryPerformanceHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns performance overview with reserved nodes", async () => {
    const ctx = makeCtx();
    ctx.provider.redshift.send
      .mockResolvedValueOnce({ ReservedNodes: [
        { ReservedNodeId: "rn-abc", NodeType: "dc2.large", NodeCount: 4, State: "active", Duration: 31536000, FixedPrice: 0, RecurringCharges: [{ RecurringChargeAmount: 0.25 }] },
      ]})
      .mockResolvedValueOnce({ Clusters: [
        { ClusterIdentifier: "analytics-prod", NodeType: "dc2.large", NumberOfNodes: 4, ClusterStatus: "available" },
      ]});
    const result = await redshiftQueryPerformanceHandler({}, ctx);
    expect(result.content).toContain("Redshift Performance Overview");
    expect(result.content).toContain("analytics-prod");
    expect(result.content).toContain("rn-abc");
  });

  it("throws noDataError when no data", async () => {
    const ctx = makeCtx();
    ctx.provider.redshift.send
      .mockResolvedValueOnce({ ReservedNodes: [] })
      .mockResolvedValueOnce({ Clusters: [] });
    await expect(redshiftQueryPerformanceHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("throws when elasticache API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.elasticache.send.mockRejectedValueOnce(new Error("ElastiCache error"));
    await expect(redshiftQueryPerformanceHandler({}, ctx)).rejects.toThrow();
  });
});
