import { describe, it, expect, vi, afterEach } from "vitest";
import { snapshotLifecycleAuditHandler } from "./handler.js";

vi.mock("@aws-sdk/client-ec2", () => ({
  EC2Client: vi.fn(function() {}),
  DescribeSnapshotsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { ec2: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("snapshotLifecycleAuditHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns snapshot audit results", async () => {
    const ctx = makeCtx();
    const recentDate = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000); // 5 days ago
    const oldDate = new Date(Date.now() - 120 * 24 * 60 * 60 * 1000); // 120 days ago
    ctx.provider.ec2.send.mockResolvedValueOnce({
      Snapshots: [
        { SnapshotId: "snap-001", VolumeId: "vol-001", VolumeSize: 50, State: "completed", Encrypted: true, StartTime: recentDate, Description: "daily backup" },
        { SnapshotId: "snap-002", VolumeId: "vol-001", VolumeSize: 50, State: "completed", Encrypted: false, StartTime: oldDate, Description: "old backup" },
      ],
    });

    const result = await snapshotLifecycleAuditHandler({}, ctx);
    expect(result.content).toContain("snap-001");
    expect(result.content).toContain("snap-002");
    expect(result.content).toContain("Older than 90 days: 1");
    expect(result.hints.some(h => h.includes("retention"))).toBe(true);
  });

  it("throws noDataError when no snapshots found", async () => {
    const ctx = makeCtx();
    ctx.provider.ec2.send.mockResolvedValueOnce({ Snapshots: [] });
    await expect(snapshotLifecycleAuditHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("paginates via NextToken and emits truncation hint when cap hit", async () => {
    const ctx = makeCtx();
    const snap = { SnapshotId: "snap-pg", VolumeId: "vol-001", VolumeSize: 20, State: "completed", Encrypted: true, StartTime: new Date(), Description: "" };
    for (let i = 0; i < 10; i++) {
      ctx.provider.ec2.send.mockResolvedValueOnce({ Snapshots: [snap], NextToken: "more" });
    }

    const result = await snapshotLifecycleAuditHandler({}, ctx);
    expect(ctx.provider.ec2.send).toHaveBeenCalledTimes(10);
    expect(result.hints.some(h => h.includes("truncated"))).toBe(true);
  });

  it("accepts cursor input and emits nextCursor when still truncated", async () => {
    const ctx = makeCtx();
    const snap = { SnapshotId: "snap-cur", VolumeId: "vol-002", VolumeSize: 10, State: "completed", Encrypted: true, StartTime: new Date(), Description: "" };
    // All 10 pages return NextToken so output is still truncated
    for (let i = 0; i < 10; i++) {
      ctx.provider.ec2.send.mockResolvedValueOnce({ Snapshots: [snap], NextToken: "cursor-page-2" });
    }

    const result = await snapshotLifecycleAuditHandler({ cursor: "cursor-page-1" }, ctx);
    // All 10 pages consumed - cap hit
    expect(ctx.provider.ec2.send).toHaveBeenCalledTimes(10);
    // Response should include nextCursor for the next page
    expect(result.pagination?.hasMore).toBe(true);
    expect(result.pagination?.nextCursor).toBe("cursor-page-2");
    expect(result.hints.some(h => h.includes("cursor"))).toBe(true);
  });

  it("HUGR_MAX_PAGES env overrides the default cap", async () => {
    const ctx = { ...makeCtx(), env: { HUGR_MAX_PAGES: "2" } };
    const snap = { SnapshotId: "snap-env", VolumeId: "vol-003", VolumeSize: 10, State: "completed", Encrypted: true, StartTime: new Date(), Description: "" };
    for (let i = 0; i < 2; i++) {
      ctx.provider.ec2.send.mockResolvedValueOnce({ Snapshots: [snap], NextToken: "more" });
    }

    await snapshotLifecycleAuditHandler({}, ctx);
    expect(ctx.provider.ec2.send).toHaveBeenCalledTimes(2);
  });
});
