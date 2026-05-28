import { describe, it, expect, vi, afterEach } from "vitest";
import { globalAcceleratorHealthHandler } from "./handler.js";

vi.mock("@aws-sdk/client-global-accelerator", () => ({
  GlobalAcceleratorClient: vi.fn(function() {}),
  ListAcceleratorsCommand: vi.fn(function() {}),
  DescribeAcceleratorCommand: vi.fn(function() {}),
  ListListenersCommand: vi.fn(function() {}),
  ListEndpointGroupsCommand: vi.fn(function() {}),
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

describe("globalAcceleratorHealthHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns formatted output with listeners and endpoint groups", async () => {
    const ctx = makeCtx();
    ctx.provider.globalaccelerator.send
      .mockResolvedValueOnce({
        Accelerators: [{
          AcceleratorArn: "arn:aws:globalaccelerator::123:accelerator/abc",
          Name: "prod-accelerator",
          Status: "DEPLOYED",
          Enabled: true,
          DnsName: "abc.awsglobalaccelerator.com",
          IpSets: [{ IpAddresses: ["75.2.1.1", "99.83.2.2"], IpFamily: "IPv4" }],
        }],
      })
      .mockResolvedValueOnce({
        Listeners: [{
          ListenerArn: "arn:listener/l1",
          Protocol: "TCP",
          PortRanges: [{ FromPort: 80, ToPort: 80 }, { FromPort: 443, ToPort: 443 }],
        }],
      })
      .mockResolvedValueOnce({
        EndpointGroups: [{
          EndpointGroupRegion: "us-east-1",
          TrafficDialPercentage: 100,
          EndpointDescriptions: [
            { EndpointId: "i-abc123", HealthState: "HEALTHY", Weight: 128 },
            { EndpointId: "i-def456", HealthState: "UNHEALTHY", Weight: 128 },
          ],
        }],
      });

    const result = await globalAcceleratorHealthHandler({}, ctx);
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("prod-accelerator");
    expect(result.content).toContain("DEPLOYED");
    expect(result.content).toContain("TCP");
    expect(result.content).toContain("HEALTHY");
    expect(result.content).toContain("UNHEALTHY");
    expect(result.content).toContain("75.2.1.1");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("uses DescribeAccelerator when ARN is provided", async () => {
    const ctx = makeCtx();
    ctx.provider.globalaccelerator.send
      .mockResolvedValueOnce({
        Accelerator: {
          AcceleratorArn: "arn:acc/specific",
          Name: "specific-acc",
          Status: "DEPLOYED",
          Enabled: true,
        },
      })
      .mockResolvedValueOnce({ Listeners: [] });

    const result = await globalAcceleratorHealthHandler({ accelerator_arn: "arn:acc/specific" }, ctx);
    expect(result.content).toContain("specific-acc");
  });

  it("throws noDataError when no accelerators", async () => {
    const ctx = makeCtx();
    ctx.provider.globalaccelerator.send.mockResolvedValueOnce({ Accelerators: [] });
    await expect(globalAcceleratorHealthHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
