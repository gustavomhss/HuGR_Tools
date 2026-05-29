import { describe, it, expect, vi, afterEach } from "vitest";
import { emrClusterHealthHandler } from "./handler.js";

vi.mock("@aws-sdk/client-emr", () => ({
  EMRClient: vi.fn(function() {}),
  ListClustersCommand: vi.fn(function() {}),
  DescribeClusterCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return {
    provider: { glue: { send: vi.fn() }, athena: { send: vi.fn() }, emr: { send: vi.fn() } },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("emrClusterHealthHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns formatted cluster health with warnings", async () => {
    const ctx = makeCtx();
    ctx.provider.emr.send
      .mockResolvedValueOnce({
        Clusters: [
          { Id: "j-ABC123", Name: "spark-prod", Status: { State: "RUNNING", Timeline: { CreationDateTime: new Date("2026-01-01") } } },
          { Id: "j-DEF456", Name: "etl-batch", Status: { State: "WAITING", Timeline: { CreationDateTime: new Date("2026-01-02") } } },
        ],
      })
      .mockResolvedValueOnce({
        Cluster: { ReleaseLabel: "emr-7.0.0", NormalizedInstanceHours: 120, AutoTerminate: false, Status: { State: "RUNNING" } },
      })
      .mockResolvedValueOnce({
        Cluster: { ReleaseLabel: "emr-6.15.0", NormalizedInstanceHours: 80, AutoTerminate: true, Status: { State: "WAITING" } },
      });

    const result = await emrClusterHealthHandler({}, ctx);
    expect(result.content).toContain("spark-prod");
    expect(result.content).toContain("etl-batch");
    expect(result.content).toContain("RUNNING: 1");
    expect(result.content).toContain("WARNING");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws noDataError when no clusters", async () => {
    const ctx = makeCtx();
    ctx.provider.emr.send.mockResolvedValueOnce({ Clusters: [] });

    await expect(emrClusterHealthHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("filters by cluster states", async () => {
    const ctx = makeCtx();
    ctx.provider.emr.send
      .mockResolvedValueOnce({
        Clusters: [{ Id: "j-123", Name: "running-cluster", Status: { State: "RUNNING" } }],
      })
      .mockResolvedValueOnce({
        Cluster: { ReleaseLabel: "emr-7.0.0", NormalizedInstanceHours: 50, AutoTerminate: true, Status: { State: "RUNNING" } },
      });

    const result = await emrClusterHealthHandler({ cluster_states: ["RUNNING"] }, ctx);
    expect(result.content).toContain("running-cluster");
  });

  it("handles detail fetch failures gracefully", async () => {
    const ctx = makeCtx();
    ctx.provider.emr.send
      .mockResolvedValueOnce({
        Clusters: [{ Id: "j-123", Name: "test-cluster", Status: { State: "RUNNING" } }],
      })
      .mockRejectedValueOnce(new Error("AccessDenied"));

    const result = await emrClusterHealthHandler({}, ctx);
    expect(result.content).toContain("test-cluster");
  });

  it("uses NormalizedInstanceHours column header (F6 fix) instead of Instances", async () => {
    const ctx = makeCtx();
    ctx.provider.emr.send
      .mockResolvedValueOnce({
        Clusters: [{ Id: "j-ABC123", Name: "spark-prod", Status: { State: "RUNNING" } }],
      })
      .mockResolvedValueOnce({
        Cluster: { ReleaseLabel: "emr-7.0.0", NormalizedInstanceHours: 200, AutoTerminate: true, Status: { State: "RUNNING" } },
      });

    const result = await emrClusterHealthHandler({}, ctx);
    // Column header should be NormalizedInstanceHours, not Instances
    expect(result.content).toContain("NormalizedInstanceHours");
    expect(result.content).not.toContain(",Instances,");
    // Value should be the actual number without "h-norm" suffix
    expect(result.content).toContain("200");
  });

  it("paginates ListClusters across multiple pages (F5 fix)", async () => {
    const ctx = makeCtx();
    // Page 1 with a Marker, page 2 without
    ctx.provider.emr.send
      .mockResolvedValueOnce({
        Clusters: [{ Id: "j-P1", Name: "cluster-page1", Status: { State: "RUNNING" } }],
        Marker: "page2-token",
      })
      .mockResolvedValueOnce({
        Clusters: [{ Id: "j-P2", Name: "cluster-page2", Status: { State: "WAITING" } }],
        Marker: undefined,
      })
      // DescribeCluster for each cluster
      .mockResolvedValueOnce({ Cluster: { ReleaseLabel: "emr-7.0.0", NormalizedInstanceHours: 10, AutoTerminate: true, Status: { State: "RUNNING" } } })
      .mockResolvedValueOnce({ Cluster: { ReleaseLabel: "emr-7.0.0", NormalizedInstanceHours: 20, AutoTerminate: true, Status: { State: "WAITING" } } });

    const result = await emrClusterHealthHandler({}, ctx);
    expect(result.content).toContain("cluster-page1");
    expect(result.content).toContain("cluster-page2");
    // Should have called ListClusters twice
    expect(ctx.provider.emr.send).toHaveBeenCalledTimes(4); // 2 list + 2 describe
  });
});
