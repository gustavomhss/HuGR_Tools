import { describe, it, expect, vi, afterEach } from "vitest";
import { filesystemBackupComplianceHandler } from "./handler.js";

vi.mock("@aws-sdk/client-efs", () => ({
  EFSClient: vi.fn(function() {}),
  DescribeBackupPolicyCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { efs: { send: vi.fn() } }, user: { id: "test", plan: "enterprise", scopes: [] } } as any;
}

describe("filesystemBackupComplianceHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns compliant status when backups enabled", async () => {
    const ctx = makeCtx();
    ctx.provider.efs.send.mockResolvedValueOnce({
      BackupPolicy: { Status: "ENABLED" },
    });

    const result = await filesystemBackupComplianceHandler({ file_system_id: "fs-001" }, ctx);
    expect(result.content).toContain("ENABLED");
    expect(result.content).toContain("Compliant: YES");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("warns when backups are disabled", async () => {
    const ctx = makeCtx();
    ctx.provider.efs.send.mockResolvedValueOnce({
      BackupPolicy: { Status: "DISABLED" },
    });

    const result = await filesystemBackupComplianceHandler({ file_system_id: "fs-002" }, ctx);
    expect(result.content).toContain("Compliant: NO");
    expect(result.content).toContain("NOT enabled");
    expect(result.hints.some(h => h.includes("Enable automatic backups"))).toBe(true);
  });

  it("throws on missing file_system_id", async () => {
    const ctx = makeCtx();
    await expect(filesystemBackupComplianceHandler({}, ctx)).rejects.toThrow();
  });
});
