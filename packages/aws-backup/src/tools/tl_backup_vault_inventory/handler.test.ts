import { describe, it, expect, vi, afterEach } from "vitest";
import { backupVaultInventoryHandler } from "./handler.js";

vi.mock("@aws-sdk/client-backup", () => ({
  BackupClient: vi.fn(function () {}),
  ListBackupVaultsCommand: vi.fn(function () {}),
  DescribeBackupVaultCommand: vi.fn(function () {}),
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

describe("backupVaultInventoryHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns vault list with summary stats", async () => {
    const ctx = makeCtx();
    ctx.provider.backup.send.mockResolvedValueOnce({
      BackupVaultList: [
        { BackupVaultName: "vault-1", NumberOfRecoveryPoints: 50, Locked: true, EncryptionKeyArn: "arn:aws:kms:key", CreationDate: new Date("2026-01-01") },
        { BackupVaultName: "vault-2", NumberOfRecoveryPoints: 30, Locked: false, CreationDate: new Date("2026-02-01") },
      ],
    });

    const result = await backupVaultInventoryHandler({}, ctx);
    expect(result.content).toContain("vault-1");
    expect(result.content).toContain("vault-2");
    expect(result.content).toContain("Total Recovery Points: 80");
    expect(result.content).toContain("Locked Vaults: 1/2");
  });

  it("returns detailed info for a specific vault", async () => {
    const ctx = makeCtx();
    ctx.provider.backup.send.mockResolvedValueOnce({
      BackupVaultName: "my-vault",
      BackupVaultArn: "arn:aws:backup:us-east-1:123:backup-vault:my-vault",
      CreationDate: new Date("2026-01-01"),
      NumberOfRecoveryPoints: 42,
      EncryptionKeyArn: "arn:aws:kms:us-east-1:123:key/my-key",
      Locked: true,
      MinRetentionDays: 7,
      MaxRetentionDays: 365,
    });

    const result = await backupVaultInventoryHandler({ vault_name: "my-vault" }, ctx);
    expect(result.content).toContain("my-vault");
    expect(result.content).toContain("42");
    expect(result.content).toContain("ENCRYPTED");
    expect(result.content).toContain("LOCKED");
    expect(result.content).toContain("GOOD");
  });

  it("throws noDataError when no vaults found", async () => {
    const ctx = makeCtx();
    ctx.provider.backup.send.mockResolvedValueOnce({ BackupVaultList: [] });

    await expect(backupVaultInventoryHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("flags security issues for unlocked vault without KMS", async () => {
    const ctx = makeCtx();
    ctx.provider.backup.send.mockResolvedValueOnce({
      BackupVaultName: "insecure-vault",
      BackupVaultArn: "arn:aws:backup:us-east-1:123:backup-vault:insecure-vault",
      CreationDate: new Date("2026-01-01"),
      NumberOfRecoveryPoints: 10,
      Locked: false,
    });

    const result = await backupVaultInventoryHandler({ vault_name: "insecure-vault" }, ctx);
    expect(result.content).toContain("REVIEW NEEDED");
    expect(result.content).toContain("NOT locked");
  });

  it("paginates via NextToken and emits truncation hint when cap hit", async () => {
    const ctx = makeCtx();
    const vault = { BackupVaultName: "vault-pg", NumberOfRecoveryPoints: 5, Locked: false, CreationDate: new Date("2026-01-01") };
    for (let i = 0; i < 10; i++) {
      ctx.provider.backup.send.mockResolvedValueOnce({ BackupVaultList: [vault], NextToken: "more" });
    }

    const result = await backupVaultInventoryHandler({}, ctx);
    expect(ctx.provider.backup.send).toHaveBeenCalledTimes(10);
    expect(result.hints.some(h => h.includes("truncated"))).toBe(true);
  });

  it("HUGR_MAX_PAGES env overrides the default cap", async () => {
    const ctx = { ...makeCtx(), env: { HUGR_MAX_PAGES: "2" } };
    const vault = { BackupVaultName: "vault-env", NumberOfRecoveryPoints: 2, Locked: false, CreationDate: new Date("2026-01-01") };
    for (let i = 0; i < 2; i++) {
      ctx.provider.backup.send.mockResolvedValueOnce({ BackupVaultList: [vault], NextToken: "more" });
    }

    const result = await backupVaultInventoryHandler({}, ctx);
    expect(ctx.provider.backup.send).toHaveBeenCalledTimes(2);
    expect(result.hints.some(h => h.includes("truncated"))).toBe(true);
  });
});
