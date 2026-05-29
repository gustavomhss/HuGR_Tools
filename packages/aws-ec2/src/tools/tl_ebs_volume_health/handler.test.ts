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

  it("paginates DescribeVolumes via NextToken and emits truncation hint when cap hit", async () => {
    const ctx = makeCtx();
    const vol = { VolumeId: "vol-pg", Size: 50, VolumeType: "gp3", State: "in-use", Encrypted: true, AvailabilityZone: "us-east-1a", Attachments: [{ InstanceId: "i-001" }] };
    // 10 pages of volumes all returning NextToken
    for (let i = 0; i < 10; i++) {
      ctx.provider.ec2.send.mockResolvedValueOnce({ Volumes: [vol], NextToken: "more" });
    }
    // final DescribeSnapshots call
    ctx.provider.ec2.send.mockResolvedValueOnce({ Snapshots: [] });

    const result = await ebsVolumeHealthHandler({}, ctx);
    expect(ctx.provider.ec2.send).toHaveBeenCalledTimes(11);
    expect(result.hints.some(h => h.includes("truncated"))).toBe(true);
  });

  it("HUGR_MAX_PAGES env overrides the default cap", async () => {
    const ctx = { ...makeCtx(), env: { HUGR_MAX_PAGES: "2" } };
    const vol = { VolumeId: "vol-env", Size: 50, VolumeType: "gp3", State: "in-use", Encrypted: true, AvailabilityZone: "us-east-1a", Attachments: [{ InstanceId: "i-001" }] };
    for (let i = 0; i < 2; i++) {
      ctx.provider.ec2.send.mockResolvedValueOnce({ Volumes: [vol], NextToken: "more" });
    }
    ctx.provider.ec2.send.mockResolvedValueOnce({ Snapshots: [] });

    await ebsVolumeHealthHandler({}, ctx);
    // 2 DescribeVolumes + 1 DescribeSnapshots
    expect(ctx.provider.ec2.send).toHaveBeenCalledTimes(3);
  });
});
