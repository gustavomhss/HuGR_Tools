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

  it("paginates via NextToken and emits truncation hint when cap hit", async () => {
    const ctx = makeCtx();
    const subnet = { SubnetId: "subnet-pg", CidrBlock: "10.0.1.0/24", AvailabilityZone: "us-east-1a", AvailableIpAddressCount: 100, MapPublicIpOnLaunch: false, VpcId: "vpc-001", Tags: [] };
    for (let i = 0; i < 10; i++) {
      ctx.provider.ec2.send.mockResolvedValueOnce({ Subnets: [subnet], NextToken: "more" });
    }

    const result = await subnetCapacityOverviewHandler({}, ctx);
    expect(ctx.provider.ec2.send).toHaveBeenCalledTimes(10);
    expect(result.hints.some(h => h.includes("truncated"))).toBe(true);
  });

  it("accepts cursor input and emits nextCursor when still truncated", async () => {
    const ctx = makeCtx();
    const subnet = { SubnetId: "subnet-cur", CidrBlock: "10.1.1.0/24", AvailabilityZone: "us-east-1b", AvailableIpAddressCount: 50, MapPublicIpOnLaunch: false, VpcId: "vpc-002", Tags: [] };
    for (let i = 0; i < 10; i++) {
      ctx.provider.ec2.send.mockResolvedValueOnce({ Subnets: [subnet], NextToken: "cursor-next" });
    }

    const result = await subnetCapacityOverviewHandler({ cursor: "cursor-page-1" }, ctx);
    // All 10 pages consumed - cap hit
    expect(ctx.provider.ec2.send).toHaveBeenCalledTimes(10);
    // Output contains pagination metadata for caller to continue
    expect(result.pagination?.hasMore).toBe(true);
    expect(result.pagination?.nextCursor).toBe("cursor-next");
    expect(result.hints.some(h => h.includes("cursor"))).toBe(true);
  });

  it("HUGR_MAX_PAGES env overrides the default cap", async () => {
    const ctx = { ...makeCtx(), env: { HUGR_MAX_PAGES: "2" } };
    const subnet = { SubnetId: "subnet-env", CidrBlock: "10.2.1.0/24", AvailabilityZone: "us-east-1a", AvailableIpAddressCount: 100, MapPublicIpOnLaunch: false, VpcId: "vpc-003", Tags: [] };
    for (let i = 0; i < 2; i++) {
      ctx.provider.ec2.send.mockResolvedValueOnce({ Subnets: [subnet], NextToken: "more" });
    }

    await subnetCapacityOverviewHandler({}, ctx);
    expect(ctx.provider.ec2.send).toHaveBeenCalledTimes(2);
  });
});
