import { describe, it, expect, vi, afterEach } from "vitest";
import { directConnectStatusHandler } from "./handler.js";

vi.mock("@aws-sdk/client-direct-connect", () => ({
  DirectConnectClient: vi.fn(function() {}),
  DescribeConnectionsCommand: vi.fn(function() {}),
  DescribeVirtualInterfacesCommand: vi.fn(function() {}),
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

describe("directConnectStatusHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns formatted output with virtual interfaces", async () => {
    const ctx = makeCtx();
    ctx.provider.directconnect.send
      .mockResolvedValueOnce({
        connections: [{
          connectionId: "dxcon-abc123",
          connectionName: "Primary DC",
          connectionState: "available",
          bandwidth: "1Gbps",
          location: "EqDC2",
          vlan: 100,
          partnerName: "Equinix",
          region: "us-east-1",
        }],
      })
      .mockResolvedValueOnce({
        virtualInterfaces: [
          {
            virtualInterfaceId: "dxvif-111",
            virtualInterfaceName: "prod-vif",
            virtualInterfaceState: "available",
            virtualInterfaceType: "private",
            vlan: 100,
            asn: 65000,
          },
        ],
      });

    const result = await directConnectStatusHandler({}, ctx);
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("dxcon-abc123");
    expect(result.content).toContain("Primary DC");
    expect(result.content).toContain("available");
    expect(result.content).toContain("1Gbps");
    expect(result.content).toContain("dxvif-111");
    expect(result.content).toContain("prod-vif");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("filters by connection_id when provided", async () => {
    const ctx = makeCtx();
    ctx.provider.directconnect.send
      .mockResolvedValueOnce({
        connections: [{
          connectionId: "dxcon-specific",
          connectionState: "available",
        }],
      })
      .mockResolvedValueOnce({ virtualInterfaces: [] });

    const result = await directConnectStatusHandler({ connection_id: "dxcon-specific" }, ctx);
    expect(result.content).toContain("dxcon-specific");
  });

  it("throws noDataError when no connections", async () => {
    const ctx = makeCtx();
    ctx.provider.directconnect.send.mockResolvedValueOnce({ connections: [] });
    await expect(directConnectStatusHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
