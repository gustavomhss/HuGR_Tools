import { describe, it, expect, vi, afterEach } from "vitest";
import { vpnConnectionHealthHandler } from "./handler.js";

vi.mock("@aws-sdk/client-ec2", () => ({
  EC2Client: vi.fn(function() {}),
  DescribeVpnConnectionsCommand: vi.fn(function() {}),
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

describe("vpnConnectionHealthHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns formatted output with tunnel telemetry", async () => {
    const ctx = makeCtx();
    ctx.provider.ec2.send.mockResolvedValueOnce({
      VpnConnections: [{
        VpnConnectionId: "vpn-abc123",
        State: "available",
        Type: "ipsec.1",
        VpnGatewayId: "vgw-111",
        TransitGatewayId: "tgw-222",
        CustomerGatewayId: "cgw-333",
        Category: "VPN",
        VgwTelemetry: [
          {
            OutsideIpAddress: "203.0.113.1",
            Status: "UP",
            StatusMessage: "",
            AcceptedRouteCount: 5,
          },
          {
            OutsideIpAddress: "203.0.113.2",
            Status: "DOWN",
            StatusMessage: "IPSEC IS DOWN",
            AcceptedRouteCount: 0,
          },
        ],
      }],
    });

    const result = await vpnConnectionHealthHandler({}, ctx);
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("vpn-abc123");
    expect(result.content).toContain("UP");
    expect(result.content).toContain("DOWN");
    expect(result.content).toContain("Tunnels (2)");
    expect(result.content).toContain("203.0.113.1");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("filters by vpn_connection_id when provided", async () => {
    const ctx = makeCtx();
    ctx.provider.ec2.send.mockResolvedValueOnce({
      VpnConnections: [{
        VpnConnectionId: "vpn-specific",
        State: "available",
        Type: "ipsec.1",
        VgwTelemetry: [],
      }],
    });

    const result = await vpnConnectionHealthHandler({ vpn_connection_id: "vpn-specific" }, ctx);
    expect(result.content).toContain("vpn-specific");
  });

  it("throws noDataError when no VPN connections", async () => {
    const ctx = makeCtx();
    ctx.provider.ec2.send.mockResolvedValueOnce({ VpnConnections: [] });
    await expect(vpnConnectionHealthHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
