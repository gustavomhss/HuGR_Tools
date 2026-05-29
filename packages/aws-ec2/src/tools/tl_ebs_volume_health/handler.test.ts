import { describe, it, expect, vi, afterEach } from "vitest";
import { ebsVolumeHealthHandler } from "./handler.js";

vi.mock("@aws-sdk/client-ec2", () => ({
  EC2Client: vi.fn(function() {}),
  DescribeVolumesCommand: vi.fn(function() {}),
  DescribeSnapshotsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { ec2: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("ebsVolumeHealthHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns volume health report", async () => {
    const ctx = makeCtx();
    ctx.provider.ec2.send
      .mockResolvedValueOnce({
        Volumes: [
          { VolumeId: "vol-001", Size: 100, VolumeType: "gp3", State: "in-use", Encrypted: true, AvailabilityZone: "us-east-1a", Attachments: [{ InstanceId: "i-001" }] },
          { VolumeId: "vol-002", Size: 50, VolumeType: "gp2", State: "available", Encrypted: false, AvailabilityZone: "us-east-1b", Attachments: [] },
        ],
      })
      .mockResolvedValueOnce({ Snapshots: [] });

    const result = await ebsVolumeHealthHandler({}, ctx);
    expect(result.content).toContain("vol-001");
    expect(result.content).toContain("vol-002");
    expect(result.content).toContain("Unattached: 1");
    expect(result.content).toContain("Unencrypted: 1");
    expect(result.hints.some(h => h.includes("unattached"))).toBe(true);
  });

  it("throws noDataError when no volumes found", async () => {
    const ctx = makeCtx();
    ctx.provider.ec2.send
      .mockResolvedValueOnce({ Volumes: [] })
      .mockResolvedValueOnce({ Snapshots: [] });
    await expect(ebsVolumeHealthHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
