import { describe, it, expect, vi, afterEach } from "vitest";
import { backupJobStatusHandler } from "./handler.js";

vi.mock("@aws-sdk/client-backup", () => ({
  BackupClient: vi.fn(function () {}),
  ListBackupJobsCommand: vi.fn(function () {}),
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

describe("backupJobStatusHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns job list with status distribution", async () => {
    const ctx = makeCtx();
    ctx.provider.backup.send.mockResolvedValueOnce({
      BackupJobs: [
        { BackupJobId: "job-1", State: "COMPLETED", ResourceType: "EBS", BackupSizeInBytes: 1073741824, CreationDate: new Date("2026-01-01") },
        { BackupJobId: "job-2", State: "COMPLETED", ResourceType: "RDS", BackupSizeInBytes: 2147483648, CreationDate: new Date("2026-01-02") },
        { BackupJobId: "job-3", State: "FAILED", ResourceType: "EBS", BackupSizeInBytes: 0, CreationDate: new Date("2026-01-03"), StatusMessage: "Access denied to resource" },
      ],
    });

    const result = await backupJobStatusHandler({}, ctx);
    expect(result.content).toContain("COMPLETED: 2");
    expect(result.content).toContain("FAILED: 1");
    expect(result.content).toContain("EBS: 2");
    expect(result.content).toContain("Access denied");
  });

  it("throws noDataError when no jobs found", async () => {
    const ctx = makeCtx();
    ctx.provider.backup.send.mockResolvedValueOnce({ BackupJobs: [] });

    await expect(backupJobStatusHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("shows failed job triage section", async () => {
    const ctx = makeCtx();
    ctx.provider.backup.send.mockResolvedValueOnce({
      BackupJobs: [
        {
          BackupJobId: "fail-1", State: "FAILED", ResourceType: "DynamoDB",
          BackupSizeInBytes: 0, CreationDate: new Date("2026-01-01"),
          ResourceArn: "arn:aws:dynamodb:us-east-1:123:table/my-table",
          StatusMessage: "Insufficient permissions",
        },
      ],
    });

    const result = await backupJobStatusHandler({ state_filter: "FAILED" }, ctx);
    expect(result.content).toContain("Failed/Aborted Job Triage");
    expect(result.content).toContain("Insufficient permissions");
    expect(result.hints.some(h => h.includes("failed"))).toBe(true);
  });

  it("calculates total backup size", async () => {
    const ctx = makeCtx();
    ctx.provider.backup.send.mockResolvedValueOnce({
      BackupJobs: [
        { BackupJobId: "j-1", State: "COMPLETED", ResourceType: "S3", BackupSizeInBytes: 5368709120, CreationDate: new Date("2026-01-01") },
      ],
    });

    const result = await backupJobStatusHandler({}, ctx);
    expect(result.content).toContain("5.00 GB");
  });
});
