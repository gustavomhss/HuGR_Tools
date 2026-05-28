import { describe, it, expect, vi, afterEach } from "vitest";
import { emrInstanceFleetStatusHandler } from "./handler.js";

vi.mock("@aws-sdk/client-emr", () => ({
  EMRClient: vi.fn(function() {}),
  ListInstanceFleetsCommand: vi.fn(function() {}),
  DescribeClusterCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return {
    provider: { glue: { send: vi.fn() }, athena: { send: vi.fn() }, emr: { send: vi.fn() } },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("emrInstanceFleetStatusHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns formatted fleet status with capacity info", async () => {
    const ctx = makeCtx();
    ctx.provider.emr.send
      .mockResolvedValueOnce({
        Cluster: { Name: "spark-prod", ReleaseLabel: "emr-7.0.0", Status: { State: "RUNNING" }, InstanceCollectionType: "INSTANCE_FLEET" },
      })
      .mockResolvedValueOnce({
        InstanceFleets: [
          { Id: "if-master", InstanceFleetType: "MASTER", Status: { State: "RUNNING" }, TargetOnDemandCapacity: 1, TargetSpotCapacity: 0, ProvisionedOnDemandCapacity: 1, ProvisionedSpotCapacity: 0, InstanceTypeSpecifications: [{ InstanceType: "m5.xlarge" }] },
          { Id: "if-core", InstanceFleetType: "CORE", Status: { State: "RUNNING" }, TargetOnDemandCapacity: 2, TargetSpotCapacity: 8, ProvisionedOnDemandCapacity: 2, ProvisionedSpotCapacity: 6, InstanceTypeSpecifications: [{ InstanceType: "r5.2xlarge" }, { InstanceType: "r5.4xlarge" }] },
        ],
      });

    const result = await emrInstanceFleetStatusHandler({ cluster_id: "j-ABC123" }, ctx);
    expect(result.content).toContain("spark-prod");
    expect(result.content).toContain("MASTER");
    expect(result.content).toContain("CORE");
    expect(result.content).toContain("WARNING"); // under-provisioned: 10 target vs 8 provisioned
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws on missing cluster_id", async () => {
    const ctx = makeCtx();
    await expect(emrInstanceFleetStatusHandler({}, ctx)).rejects.toThrow(/required/);
  });

  it("throws noDataError when no fleets (instance groups cluster)", async () => {
    const ctx = makeCtx();
    const err = new Error("Cluster uses instance groups, not instance fleets");
    err.name = "InvalidRequestException";
    ctx.provider.emr.send
      .mockResolvedValueOnce({ Cluster: { Name: "ig-cluster", Status: { State: "RUNNING" } } })
      .mockRejectedValueOnce(err);

    await expect(emrInstanceFleetStatusHandler({ cluster_id: "j-IG" }, ctx))
      .rejects.toThrow("No data found");
  });

  it("throws noDataError when no fleets returned", async () => {
    const ctx = makeCtx();
    ctx.provider.emr.send
      .mockResolvedValueOnce({ Cluster: { Name: "empty" } })
      .mockResolvedValueOnce({ InstanceFleets: [] });

    await expect(emrInstanceFleetStatusHandler({ cluster_id: "j-EMPTY" }, ctx))
      .rejects.toThrow("No data found");
  });
});
