import { describe, it, expect, vi, afterEach } from "vitest";
import { transitGatewayTopologyHandler } from "./handler.js";

vi.mock("@aws-sdk/client-ec2", () => ({
  EC2Client: vi.fn(function() {}),
  DescribeTransitGatewaysCommand: vi.fn(function() {}),
  DescribeTransitGatewayAttachmentsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return {
    provider: {
      ec2: { send: vi.fn() },
      directconnect: { send: vi.fn() },
      globalaccelerator: { send: vi.fn() },
    },
    user: { id: "test", tier: "enterprise" },
    clock: { now: () => new Date() },
  } as any;
}

describe("transitGatewayTopologyHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns formatted output for happy path", async () => {
    const ctx = makeCtx();
    ctx.provider.ec2.send
      .mockResolvedValueOnce({
        TransitGateways: [{
          TransitGatewayId: "tgw-abc123",
          State: "available",
          OwnerId: "123456789012",
          Description: "Main TGW",
          Options: { AmazonSideAsn: 64512, AutoAcceptSharedAttachments: "enable", DnsSupport: "enable" },
        }],
      })
      .mockResolvedValueOnce({
        TransitGatewayAttachments: [
          {
            TransitGatewayAttachmentId: "tgw-attach-001",
            ResourceType: "vpc",
            State: "available",
            ResourceId: "vpc-111",
          },
          {
            TransitGatewayAttachmentId: "tgw-attach-002",
            ResourceType: "vpn",
            State: "available",
            ResourceId: "vpn-222",
          },
        ],
      });

    const result = await transitGatewayTopologyHandler({}, ctx);
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("tgw-abc123");
    expect(result.content).toContain("available");
    expect(result.content).toContain("vpc");
    expect(result.content).toContain("vpn");
    expect(result.content).toContain("Attachments (2)");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("filters by transit_gateway_id when provided", async () => {
    const ctx = makeCtx();
    ctx.provider.ec2.send
      .mockResolvedValueOnce({
        TransitGateways: [{
          TransitGatewayId: "tgw-specific",
          State: "available",
          OwnerId: "123456789012",
          Options: {},
        }],
      })
      .mockResolvedValueOnce({ TransitGatewayAttachments: [] });

    const result = await transitGatewayTopologyHandler({ transit_gateway_id: "tgw-specific" }, ctx);
    expect(result.content).toContain("tgw-specific");
  });

  it("throws noDataError when no transit gateways", async () => {
    const ctx = makeCtx();
    ctx.provider.ec2.send.mockResolvedValueOnce({ TransitGateways: [] });
    await expect(transitGatewayTopologyHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
