import { describe, it, expect, vi, afterEach } from "vitest";
import { fsxFilesystemHealthHandler } from "./handler.js";

vi.mock("@aws-sdk/client-fsx", () => ({
  FSxClient: vi.fn(function () {}),
  DescribeFileSystemsCommand: vi.fn(function () {}),
  DescribeBackupsCommand: vi.fn(function () {}),
}));

function makeCtx() {
  return {
    provider: {
      backup: { send: vi.fn() },
      glacier: { send: vi.fn() },
      fsx: { send: vi.fn() },
    },
    user: { id: "test", tier: "enterprise" },
    clock: { now: () => new Date() },
  } as any;
}

describe("fsxFilesystemHealthHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns file system list with distributions", async () => {
    const ctx = makeCtx();
    ctx.provider.fsx.send
      .mockResolvedValueOnce({
        FileSystems: [
          { FileSystemId: "fs-001", FileSystemType: "LUSTRE", Lifecycle: "AVAILABLE", StorageCapacity: 1200, StorageType: "SSD", CreationTime: new Date("2026-01-01") },
          { FileSystemId: "fs-002", FileSystemType: "WINDOWS", Lifecycle: "AVAILABLE", StorageCapacity: 500, StorageType: "HDD", CreationTime: new Date("2026-02-01") },
        ],
      })
      .mockResolvedValueOnce({ Backups: [] });

    const result = await fsxFilesystemHealthHandler({}, ctx);
    expect(result.content).toContain("fs-001");
    expect(result.content).toContain("fs-002");
    expect(result.content).toContain("LUSTRE: 1");
    expect(result.content).toContain("WINDOWS: 1");
    expect(result.content).toContain("1700 GB");
  });

  it("returns detailed info for a specific filesystem", async () => {
    const ctx = makeCtx();
    ctx.provider.fsx.send
      .mockResolvedValueOnce({
        FileSystems: [{
          FileSystemId: "fs-123",
          FileSystemType: "LUSTRE",
          Lifecycle: "AVAILABLE",
          StorageCapacity: 3600,
          StorageType: "SSD",
          CreationTime: new Date("2026-01-01"),
          DNSName: "fs-123.fsx.us-east-1.amazonaws.com",
          OwnerId: "123456789",
          VpcId: "vpc-abc",
          SubnetIds: ["subnet-1", "subnet-2"],
          Tags: [{ Key: "env", Value: "prod" }],
        }],
      })
      .mockResolvedValueOnce({
        Backups: [{
          BackupId: "backup-001",
          Lifecycle: "AVAILABLE",
          CreationTime: new Date("2026-03-20"),
          Type: "USER_INITIATED",
        }],
      });

    const result = await fsxFilesystemHealthHandler({ filesystem_id: "fs-123" }, ctx);
    expect(result.content).toContain("fs-123");
    expect(result.content).toContain("LUSTRE");
    expect(result.content).toContain("3600 GB");
    expect(result.content).toContain("HEALTHY");
    expect(result.content).toContain("backup-001");
    expect(result.content).toContain("env: prod");
  });

  it("throws noDataError when no file systems found", async () => {
    const ctx = makeCtx();
    ctx.provider.fsx.send
      .mockResolvedValueOnce({ FileSystems: [] })
      .mockResolvedValueOnce({ Backups: [] });

    await expect(fsxFilesystemHealthHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("detects unhealthy filesystem with no backups", async () => {
    const ctx = makeCtx();
    ctx.provider.fsx.send
      .mockResolvedValueOnce({
        FileSystems: [{
          FileSystemId: "fs-bad",
          FileSystemType: "ONTAP",
          Lifecycle: "MISCONFIGURED",
          StorageCapacity: 100,
          StorageType: "SSD",
          CreationTime: new Date("2026-01-01"),
          FailureDetails: { Message: "Storage tier unavailable" },
        }],
      })
      .mockResolvedValueOnce({ Backups: [] });

    const result = await fsxFilesystemHealthHandler({ filesystem_id: "fs-bad" }, ctx);
    expect(result.content).toContain("ATTENTION NEEDED");
    expect(result.content).toContain("No backups found");
    expect(result.content).toContain("MISCONFIGURED");
  });

  it("handles backup API failure gracefully", async () => {
    const ctx = makeCtx();
    ctx.provider.fsx.send
      .mockResolvedValueOnce({
        FileSystems: [
          { FileSystemId: "fs-ok", FileSystemType: "LUSTRE", Lifecycle: "AVAILABLE", StorageCapacity: 500, StorageType: "SSD", CreationTime: new Date("2026-01-01") },
        ],
      })
      .mockRejectedValueOnce(new Error("Access denied"));

    const result = await fsxFilesystemHealthHandler({}, ctx);
    expect(result.content).toContain("fs-ok");
  });
});
