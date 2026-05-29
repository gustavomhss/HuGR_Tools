import { describe, it, expect, vi, afterEach } from "vitest";
import { instanceInventoryHandler } from "./handler.js";

vi.mock("@aws-sdk/client-ec2", () => ({
  EC2Client: vi.fn(function() {}),
  DescribeInstancesCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { ec2: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("instanceInventoryHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns instance inventory", async () => {
    const ctx = makeCtx();
    ctx.provider.ec2.send.mockResolvedValueOnce({
      Reservations: [{
        Instances: [
          { InstanceId: "i-001", InstanceType: "t3.medium", State: { Name: "running" }, Placement: { AvailabilityZone: "us-east-1a" }, PrivateIpAddress: "10.0.1.5", VpcId: "vpc-001", LaunchTime: new Date("2026-01-01"), Tags: [{ Key: "Name", Value: "web-1" }] },
          { InstanceId: "i-002", InstanceType: "m5.large", State: { Name: "stopped" }, Placement: { AvailabilityZone: "us-east-1b" }, PrivateIpAddress: "10.0.2.5", VpcId: "vpc-001", LaunchTime: new Date("2026-02-01"), Tags: [] },
        ],
      }],
    });

    const result = await instanceInventoryHandler({}, ctx);
    expect(result.content).toContain("i-001");
    expect(result.content).toContain("i-002");
    expect(result.content).toContain("running: 1");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws noDataError when no instances found", async () => {
    const ctx = makeCtx();
    ctx.provider.ec2.send.mockResolvedValueOnce({ Reservations: [] });
    await expect(instanceInventoryHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
