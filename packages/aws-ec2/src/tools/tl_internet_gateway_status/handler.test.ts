import { describe, it, expect, vi, afterEach } from "vitest";
import { internetGatewayStatusHandler } from "./handler.js";

vi.mock("@aws-sdk/client-ec2", () => ({
  EC2Client: vi.fn(function() {}),
  DescribeInternetGatewaysCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { ec2: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("internetGatewayStatusHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns IGW status", async () => {
    const ctx = makeCtx();
    ctx.provider.ec2.send.mockResolvedValueOnce({
      InternetGateways: [
        { InternetGatewayId: "igw-001", Attachments: [{ VpcId: "vpc-001", State: "attached" }], Tags: [{ Key: "Name", Value: "main-igw" }] },
      ],
    });

    const result = await internetGatewayStatusHandler({}, ctx);
    expect(result.content).toContain("igw-001");
    expect(result.content).toContain("main-igw");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws noDataError when no IGWs found", async () => {
    const ctx = makeCtx();
    ctx.provider.ec2.send.mockResolvedValueOnce({ InternetGateways: [] });
    await expect(internetGatewayStatusHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
