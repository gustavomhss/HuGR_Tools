import { describe, it, expect, vi, afterEach } from "vitest";
import { natGatewayOverviewHandler } from "./handler.js";

vi.mock("@aws-sdk/client-ec2", () => ({
  EC2Client: vi.fn(function() {}),
  DescribeNatGatewaysCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { ec2: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("natGatewayOverviewHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns NAT gateway overview", async () => {
    const ctx = makeCtx();
    ctx.provider.ec2.send.mockResolvedValueOnce({
      NatGateways: [
        { NatGatewayId: "nat-001", State: "available", VpcId: "vpc-001", SubnetId: "subnet-001", ConnectivityType: "public", NatGatewayAddresses: [{ PublicIp: "54.1.2.3" }], CreateTime: new Date("2026-01-01"), Tags: [{ Key: "Name", Value: "prod-nat" }] },
      ],
    });

    const result = await natGatewayOverviewHandler({}, ctx);
    expect(result.content).toContain("nat-001");
    expect(result.content).toContain("prod-nat");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws noDataError when no NAT gateways found", async () => {
    const ctx = makeCtx();
    ctx.provider.ec2.send.mockResolvedValueOnce({ NatGateways: [] });
    await expect(natGatewayOverviewHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("paginates via NextToken and emits truncation hint when cap hit", async () => {
    const ctx = makeCtx();
    const ngw = { NatGatewayId: "nat-pg", State: "available", VpcId: "vpc-001", SubnetId: "subnet-001", ConnectivityType: "public", NatGatewayAddresses: [], CreateTime: new Date(), Tags: [] };
    for (let i = 0; i < 10; i++) {
      ctx.provider.ec2.send.mockResolvedValueOnce({ NatGateways: [ngw], NextToken: "more" });
    }

    const result = await natGatewayOverviewHandler({}, ctx);
    expect(ctx.provider.ec2.send).toHaveBeenCalledTimes(10);
    expect(result.hints.some(h => h.includes("truncated"))).toBe(true);
  });

  it("HUGR_MAX_PAGES env overrides the default cap", async () => {
    const ctx = { ...makeCtx(), env: { HUGR_MAX_PAGES: "2" } };
    const ngw = { NatGatewayId: "nat-env", State: "available", VpcId: "vpc-002", SubnetId: "subnet-002", ConnectivityType: "public", NatGatewayAddresses: [], CreateTime: new Date(), Tags: [] };
    for (let i = 0; i < 2; i++) {
      ctx.provider.ec2.send.mockResolvedValueOnce({ NatGateways: [ngw], NextToken: "more" });
    }

    await natGatewayOverviewHandler({}, ctx);
    expect(ctx.provider.ec2.send).toHaveBeenCalledTimes(2);
  });
});
