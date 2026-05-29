import { describe, it, expect, vi, afterEach } from "vitest";
import { regionServiceMapHandler } from "./handler.js";

vi.mock("@aws-sdk/client-ec2", () => ({
  EC2Client: vi.fn(function() {}),
  DescribeRegionsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { ec2: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("regionServiceMapHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns region map", async () => {
    const ctx = makeCtx();
    ctx.provider.ec2.send.mockResolvedValueOnce({
      Regions: [
        { RegionName: "us-east-1", Endpoint: "ec2.us-east-1.amazonaws.com", OptInStatus: "opt-in-not-required" },
        { RegionName: "eu-west-1", Endpoint: "ec2.eu-west-1.amazonaws.com", OptInStatus: "opt-in-not-required" },
        { RegionName: "ap-southeast-3", Endpoint: "ec2.ap-southeast-3.amazonaws.com", OptInStatus: "opted-in" },
      ],
    });

    const result = await regionServiceMapHandler({}, ctx);
    expect(result.content).toContain("us-east-1");
    expect(result.content).toContain("eu-west-1");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws noDataError when no regions found", async () => {
    const ctx = makeCtx();
    ctx.provider.ec2.send.mockResolvedValueOnce({ Regions: [] });
    await expect(regionServiceMapHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
