import { describe, it, expect, vi, afterEach } from "vitest";
import { subnetCapacityOverviewHandler } from "./handler.js";

vi.mock("@aws-sdk/client-ec2", () => ({
  EC2Client: vi.fn(function() {}),
  DescribeSubnetsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { ec2: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("subnetCapacityOverviewHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns subnet capacity overview", async () => {
    const ctx = makeCtx();
    ctx.provider.ec2.send.mockResolvedValueOnce({
      Subnets: [
        { SubnetId: "subnet-001", CidrBlock: "10.0.1.0/24", AvailabilityZone: "us-east-1a", AvailableIpAddressCount: 200, MapPublicIpOnLaunch: true, VpcId: "vpc-001", Tags: [{ Key: "Name", Value: "public-1" }] },
        { SubnetId: "subnet-002", CidrBlock: "10.0.2.0/24", AvailabilityZone: "us-east-1b", AvailableIpAddressCount: 5, MapPublicIpOnLaunch: false, VpcId: "vpc-001", Tags: [{ Key: "Name", Value: "private-1" }] },
      ],
    });

    const result = await subnetCapacityOverviewHandler({}, ctx);
    expect(result.content).toContain("subnet-001");
    expect(result.content).toContain("Low capacity");
    expect(result.hints.some(h => h.includes("fewer than 10"))).toBe(true);
  });

  it("throws noDataError when no subnets found", async () => {
    const ctx = makeCtx();
    ctx.provider.ec2.send.mockResolvedValueOnce({ Subnets: [] });
    await expect(subnetCapacityOverviewHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
