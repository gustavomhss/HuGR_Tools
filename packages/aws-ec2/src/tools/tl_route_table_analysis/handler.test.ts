import { describe, it, expect, vi, afterEach } from "vitest";
import { routeTableAnalysisHandler } from "./handler.js";

vi.mock("@aws-sdk/client-ec2", () => ({
  EC2Client: vi.fn(function() {}),
  DescribeRouteTablesCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { ec2: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("routeTableAnalysisHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns route table analysis", async () => {
    const ctx = makeCtx();
    ctx.provider.ec2.send.mockResolvedValueOnce({
      RouteTables: [
        {
          RouteTableId: "rtb-001", VpcId: "vpc-001",
          Associations: [{ Main: true }],
          Routes: [
            { DestinationCidrBlock: "10.0.0.0/16", GatewayId: "local", State: "active" },
            { DestinationCidrBlock: "0.0.0.0/0", GatewayId: "igw-001", State: "active" },
          ],
          Tags: [{ Key: "Name", Value: "main-rt" }],
        },
      ],
    });

    const result = await routeTableAnalysisHandler({}, ctx);
    expect(result.content).toContain("main-rt");
    expect(result.content).toContain("igw-001");
    expect(result.content).toContain("(main)");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws noDataError when no route tables found", async () => {
    const ctx = makeCtx();
    ctx.provider.ec2.send.mockResolvedValueOnce({ RouteTables: [] });
    await expect(routeTableAnalysisHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
