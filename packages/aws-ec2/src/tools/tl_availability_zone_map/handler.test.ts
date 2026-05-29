import { describe, it, expect, vi, afterEach } from "vitest";
import { availabilityZoneMapHandler } from "./handler.js";

vi.mock("@aws-sdk/client-ec2", () => ({
  EC2Client: vi.fn(function() {}),
  DescribeAvailabilityZonesCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { ec2: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("availabilityZoneMapHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns AZ map with zone details", async () => {
    const ctx = makeCtx();
    ctx.provider.ec2.send.mockResolvedValueOnce({
      AvailabilityZones: [
        { ZoneName: "us-east-1a", ZoneId: "use1-az1", State: "available", ZoneType: "availability-zone", GroupName: "us-east-1" },
        { ZoneName: "us-east-1b", ZoneId: "use1-az2", State: "available", ZoneType: "availability-zone", GroupName: "us-east-1" },
        { ZoneName: "us-east-1-wl1-bos-wlz-1", ZoneId: "use1-wl1-bos-wlz1", State: "available", ZoneType: "wavelength-zone", GroupName: "us-east-1-wl1" },
      ],
    });

    const result = await availabilityZoneMapHandler({}, ctx);
    expect(result.content).toContain("us-east-1a");
    expect(result.content).toContain("use1-az1");
    expect(result.content).toContain("availability-zone: 2");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws noDataError when no zones found", async () => {
    const ctx = makeCtx();
    ctx.provider.ec2.send.mockResolvedValueOnce({ AvailabilityZones: [] });
    await expect(availabilityZoneMapHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
