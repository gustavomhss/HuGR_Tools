import { describe, it, expect, vi, afterEach } from "vitest";
import { vpcTopologySnapshotHandler } from "./handler.js";

vi.mock("@aws-sdk/client-ec2", () => ({
  EC2Client: vi.fn(function() {}),
  DescribeVpcsCommand: vi.fn(function() {}),
  DescribeSubnetsCommand: vi.fn(function() {}),
  DescribeRouteTablesCommand: vi.fn(function() {}),
  DescribeInternetGatewaysCommand: vi.fn(function() {}),
  DescribeNatGatewaysCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { ec2: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("vpcTopologySnapshotHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns VPC topology", async () => {
    const ctx = makeCtx();
    ctx.provider.ec2.send
      .mockResolvedValueOnce({
        Vpcs: [{ VpcId: "vpc-001", CidrBlock: "10.0.0.0/16", State: "available", IsDefault: false, Tags: [{ Key: "Name", Value: "prod-vpc" }] }],
      })
      .mockResolvedValueOnce({
        Subnets: [{ SubnetId: "subnet-001", VpcId: "vpc-001", CidrBlock: "10.0.1.0/24", AvailabilityZone: "us-east-1a", AvailableIpAddressCount: 200, MapPublicIpOnLaunch: true, Tags: [{ Key: "Name", Value: "pub-1" }] }],
      })
      .mockResolvedValueOnce({
        RouteTables: [{ RouteTableId: "rtb-001", VpcId: "vpc-001", Associations: [{ Main: true }], Routes: [{ DestinationCidrBlock: "0.0.0.0/0", GatewayId: "igw-001" }], Tags: [] }],
      })
      .mockResolvedValueOnce({
        InternetGateways: [{ InternetGatewayId: "igw-001", Attachments: [{ VpcId: "vpc-001" }] }],
      })
      .mockResolvedValueOnce({
        NatGateways: [],
      });

    const result = await vpcTopologySnapshotHandler({}, ctx);
    expect(result.content).toContain("prod-vpc");
    expect(result.content).toContain("igw-001");
    expect(result.content).toContain("pub-1");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws noDataError when no VPCs found", async () => {
    const ctx = makeCtx();
    ctx.provider.ec2.send
      .mockResolvedValueOnce({ Vpcs: [] })
      .mockResolvedValueOnce({ Subnets: [] })
      .mockResolvedValueOnce({ RouteTables: [] })
      .mockResolvedValueOnce({ InternetGateways: [] })
      .mockResolvedValueOnce({ NatGateways: [] });
    await expect(vpcTopologySnapshotHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
