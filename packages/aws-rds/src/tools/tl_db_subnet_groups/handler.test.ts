import { describe, it, expect, vi, afterEach } from "vitest";
import { dbSubnetGroupsHandler } from "./handler.js";

vi.mock("@aws-sdk/client-rds", () => ({
  RDSClient: vi.fn(function() {}),
  DescribeDBSubnetGroupsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { rds: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("dbSubnetGroupsHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns subnet groups list", async () => {
    const ctx = makeCtx();
    ctx.provider.rds.send.mockResolvedValueOnce({
      DBSubnetGroups: [{
        DBSubnetGroupName: "default-vpc", VpcId: "vpc-123", SubnetGroupStatus: "Complete",
        DBSubnetGroupDescription: "Default VPC subnet group",
        Subnets: [
          { SubnetIdentifier: "subnet-a", SubnetAvailabilityZone: { Name: "us-east-1a" }, SubnetStatus: "Active" },
          { SubnetIdentifier: "subnet-b", SubnetAvailabilityZone: { Name: "us-east-1b" }, SubnetStatus: "Active" },
        ],
      }],
    });

    const result = await dbSubnetGroupsHandler({}, ctx);
    expect(result.content).toContain("default-vpc");
    expect(result.content).toContain("vpc-123");
    expect(result.content).toContain("us-east-1a");
  });

  it("throws noDataError when no subnet groups", async () => {
    const ctx = makeCtx();
    ctx.provider.rds.send.mockResolvedValueOnce({ DBSubnetGroups: [] });
    await expect(dbSubnetGroupsHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
