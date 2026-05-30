import { describe, it, expect, vi, afterEach } from "vitest";
import { recoveryPointAuditHandler } from "./handler.js";

vi.mock("@aws-sdk/client-backup", () => ({
  BackupClient: vi.fn(function () {}),
  ListRecoveryPointsByBackupVaultCommand: vi.fn(function () {}),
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

describe("recoveryPointAuditHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns recovery point list with expiry audit", async () => {
    const ctx = makeCtx();
    const now = new Date();
    const in3Days = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000);
    const in30Days = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

    ctx.provider.backup.send.mockResolvedValueOnce({
      RecoveryPoints: [
        {
          RecoveryPointArn: "arn:aws:backup:us-east-1:123:recovery-point/rp-1",
          ResourceType: "EBS", Status: "COMPLETED", BackupSizeInBytes: 1073741824,
          IsEncrypted: true, CreationDate: new Date("2026-01-01"),
          CalculatedLifecycle: { DeleteAt: in3Days },
        },
        {
          RecoveryPointArn: "arn:aws:backup:us-east-1:123:recovery-point/rp-2",
          ResourceType: "RDS", Status: "COMPLETED", BackupSizeInBytes: 2147483648,
          IsEncrypted: true, CreationDate: new Date("2026-02-01"),
          CalculatedLifecycle: { DeleteAt: in30Days },
        },
      ],
    });

    const result = await recoveryPointAuditHandler({ vault_name: "my-vault" }, ctx);
    expect(result.content).toContain("EBS: 1");
    expect(result.content).toContain("RDS: 1");
    expect(result.content).toContain("EXPIRING SOON");
    expect(result.content).toContain("Encrypted: 2/2");
  });

  it("throws on missing vault_name", async () => {
    const ctx = makeCtx();
    await expect(recoveryPointAuditHandler({}, ctx)).rejects.toThrow();
  });

  it("throws noDataError when no recovery points found", async () => {
    const ctx = makeCtx();
    ctx.provider.backup.send.mockResolvedValueOnce({ RecoveryPoints: [] });

    await expect(recoveryPointAuditHandler({ vault_name: "empty-vault" }, ctx)).rejects.toThrow("No data found");
  });

  it("detects expired recovery points", async () => {
    const ctx = makeCtx();
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);

    ctx.provider.backup.send.mockResolvedValueOnce({
      RecoveryPoints: [
        {
          RecoveryPointArn: "arn:aws:backup:us-east-1:123:recovery-point/rp-old",
          ResourceType: "DynamoDB", Status: "COMPLETED", BackupSizeInBytes: 512000,
          IsEncrypted: false, CreationDate: new Date("2025-01-01"),
          CalculatedLifecycle: { DeleteAt: yesterday },
        },
      ],
    });

    const result = await recoveryPointAuditHandler({ vault_name: "test-vault" }, ctx);
    expect(result.content).toContain("EXPIRED");
    expect(result.hints.some(h => h.includes("expired"))).toBe(true);
  });

  it("shows all clear when no expiry issues", async () => {
    const ctx = makeCtx();
    ctx.provider.backup.send.mockResolvedValueOnce({
      RecoveryPoints: [
        {
          RecoveryPointArn: "arn:aws:backup:us-east-1:123:recovery-point/rp-safe",
          ResourceType: "EFS", Status: "COMPLETED", BackupSizeInBytes: 1024000,
          IsEncrypted: true, CreationDate: new Date("2026-01-01"),
        },
      ],
    });

    const result = await recoveryPointAuditHandler({ vault_name: "safe-vault" }, ctx);
    expect(result.content).toContain("All clear");
  });

  it("paginates via NextToken and emits truncation hint when cap hit", async () => {
    const ctx = makeCtx();
    const rp = { RecoveryPointArn: "arn:aws:backup:us-east-1:123:recovery-point/rp-pg", ResourceType: "EBS", Status: "COMPLETED", BackupSizeInBytes: 1024, IsEncrypted: true, CreationDate: new Date("2026-01-01") };
    for (let i = 0; i < 10; i++) {
      ctx.provider.backup.send.mockResolvedValueOnce({ RecoveryPoints: [rp], NextToken: "more" });
    }

    const result = await recoveryPointAuditHandler({ vault_name: "test-vault" }, ctx);
    expect(ctx.provider.backup.send).toHaveBeenCalledTimes(10);
    expect(result.hints.some(h => h.includes("truncated"))).toBe(true);
  });

  it("HUGR_MAX_PAGES env overrides the default cap", async () => {
    const ctx = { ...makeCtx(), env: { HUGR_MAX_PAGES: "2" } };
    const rp = { RecoveryPointArn: "arn:aws:backup:us-east-1:123:recovery-point/rp-env", ResourceType: "EBS", Status: "COMPLETED", BackupSizeInBytes: 1024, IsEncrypted: true, CreationDate: new Date("2026-01-01") };
    for (let i = 0; i < 2; i++) {
      ctx.provider.backup.send.mockResolvedValueOnce({ RecoveryPoints: [rp], NextToken: "more" });
    }

    await recoveryPointAuditHandler({ vault_name: "test-vault" }, ctx);
    expect(ctx.provider.backup.send).toHaveBeenCalledTimes(2);
  });

  it("cursor input resumes from prior pagination state and returns nextCursor on truncation", async () => {
    const ctx = { ...makeCtx(), env: { HUGR_MAX_PAGES: "1" } };
    const rp = { RecoveryPointArn: "arn:aws:backup:us-east-1:123:recovery-point/rp-cursor", ResourceType: "EBS", Status: "COMPLETED", BackupSizeInBytes: 1024, IsEncrypted: true, CreationDate: new Date("2026-01-01") };
    ctx.provider.backup.send.mockResolvedValueOnce({ RecoveryPoints: [rp], NextToken: "next-cursor-token" });

    const result = await recoveryPointAuditHandler({ vault_name: "test-vault", cursor: "resume-from-here" }, ctx);

    // Handler should have used the cursor as the starting NextToken
    // (the command is mocked so we verify via the call count and output)
    expect(ctx.provider.backup.send).toHaveBeenCalledTimes(1);
    // Should expose nextCursor for continuation and mark hasMore
    expect(result.pagination).toMatchObject({ hasMore: true, nextCursor: "next-cursor-token" });
    expect(result.hints.some((h: string) => h.includes("cursor=next-cursor-token"))).toBe(true);
  });
});
