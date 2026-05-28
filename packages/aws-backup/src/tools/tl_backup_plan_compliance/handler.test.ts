import { describe, it, expect, vi, afterEach } from "vitest";
import { backupPlanComplianceHandler } from "./handler.js";

vi.mock("@aws-sdk/client-backup", () => ({
  BackupClient: vi.fn(function () {}),
  ListBackupPlansCommand: vi.fn(function () {}),
  GetBackupPlanCommand: vi.fn(function () {}),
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

describe("backupPlanComplianceHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns backup plan list", async () => {
    const ctx = makeCtx();
    ctx.provider.backup.send.mockResolvedValueOnce({
      BackupPlansList: [
        { BackupPlanName: "daily-plan", BackupPlanId: "plan-123", CreationDate: new Date("2026-01-01"), LastExecutionDate: new Date("2026-03-20") },
        { BackupPlanName: "weekly-plan", BackupPlanId: "plan-456", CreationDate: new Date("2026-02-01") },
      ],
    });

    const result = await backupPlanComplianceHandler({}, ctx);
    expect(result.content).toContain("daily-plan");
    expect(result.content).toContain("weekly-plan");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("returns detailed compliance report for a specific plan", async () => {
    const ctx = makeCtx();
    ctx.provider.backup.send.mockResolvedValueOnce({
      BackupPlan: {
        BackupPlanName: "my-plan",
        Rules: [
          {
            RuleName: "daily-rule", TargetBackupVaultName: "my-vault",
            ScheduleExpression: "cron(0 5 ? * * *)",
            Lifecycle: { DeleteAfterDays: 30, MoveToColdStorageAfterDays: 7 },
            StartWindowMinutes: 60, CompletionWindowMinutes: 120,
          },
        ],
      },
      BackupPlanId: "plan-123",
      VersionId: "ver-abc",
      CreationDate: new Date("2026-01-01"),
      LastExecutionDate: new Date("2026-03-20"),
    });

    const result = await backupPlanComplianceHandler({ plan_id: "plan-123" }, ctx);
    expect(result.content).toContain("my-plan");
    expect(result.content).toContain("daily-rule");
    expect(result.content).toContain("cron");
    expect(result.content).toContain("30 days");
    expect(result.content).toContain("PASS");
  });

  it("throws noDataError when no plans found", async () => {
    const ctx = makeCtx();
    ctx.provider.backup.send.mockResolvedValueOnce({ BackupPlansList: [] });

    await expect(backupPlanComplianceHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("detects compliance issues in plan rules", async () => {
    const ctx = makeCtx();
    ctx.provider.backup.send.mockResolvedValueOnce({
      BackupPlan: {
        BackupPlanName: "bad-plan",
        Rules: [
          { RuleName: "no-schedule-rule", TargetBackupVaultName: "vault" },
        ],
      },
      BackupPlanId: "plan-bad",
      VersionId: "ver-1",
      CreationDate: new Date("2026-01-01"),
    });

    const result = await backupPlanComplianceHandler({ plan_id: "plan-bad" }, ctx);
    expect(result.content).toContain("REVIEW NEEDED");
    expect(result.content).toContain("no schedule");
    expect(result.content).toContain("never deleted");
  });
});
