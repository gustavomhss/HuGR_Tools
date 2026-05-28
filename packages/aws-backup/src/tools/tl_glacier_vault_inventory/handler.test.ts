import { describe, it, expect, vi, afterEach } from "vitest";
import { glacierVaultInventoryHandler } from "./handler.js";

vi.mock("@aws-sdk/client-glacier", () => ({
  GlacierClient: vi.fn(function () {}),
  ListVaultsCommand: vi.fn(function () {}),
  DescribeVaultCommand: vi.fn(function () {}),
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

describe("glacierVaultInventoryHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns glacier vault list with summary", async () => {
    const ctx = makeCtx();
    ctx.provider.glacier.send.mockResolvedValueOnce({
      VaultList: [
        { VaultName: "archive-1", NumberOfArchives: 100, SizeInBytes: 1099511627776, CreationDate: "2025-01-01T00:00:00Z", LastInventoryDate: "2026-03-01T00:00:00Z" },
        { VaultName: "archive-2", NumberOfArchives: 50, SizeInBytes: 549755813888, CreationDate: "2025-06-01T00:00:00Z", LastInventoryDate: "2026-02-01T00:00:00Z" },
      ],
    });

    const result = await glacierVaultInventoryHandler({}, ctx);
    expect(result.content).toContain("archive-1");
    expect(result.content).toContain("archive-2");
    expect(result.content).toContain("Total Archives: 150");
    expect(result.content).toContain("TB");
  });

  it("returns detailed info for a specific vault", async () => {
    const ctx = makeCtx();
    ctx.provider.glacier.send.mockResolvedValueOnce({
      VaultName: "my-glacier-vault",
      VaultARN: "arn:aws:glacier:us-east-1:123:vaults/my-glacier-vault",
      CreationDate: "2025-01-01T00:00:00Z",
      NumberOfArchives: 1000,
      SizeInBytes: 10995116277760,
      LastInventoryDate: "2026-03-20T00:00:00Z",
    });

    const result = await glacierVaultInventoryHandler({ vault_name: "my-glacier-vault" }, ctx);
    expect(result.content).toContain("my-glacier-vault");
    expect(result.content).toContain("1000");
    expect(result.content).toContain("TB");
    expect(result.content).toContain("Cost Estimate");
  });

  it("throws noDataError when no vaults found", async () => {
    const ctx = makeCtx();
    ctx.provider.glacier.send.mockResolvedValueOnce({ VaultList: [] });

    await expect(glacierVaultInventoryHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("warns about stale inventory", async () => {
    const ctx = makeCtx();
    const oldDate = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000).toISOString(); // 60 days ago

    ctx.provider.glacier.send.mockResolvedValueOnce({
      VaultName: "stale-vault",
      VaultARN: "arn:aws:glacier:us-east-1:123:vaults/stale-vault",
      CreationDate: "2025-01-01T00:00:00Z",
      NumberOfArchives: 50,
      SizeInBytes: 1073741824,
      LastInventoryDate: oldDate,
    });

    const result = await glacierVaultInventoryHandler({ vault_name: "stale-vault" }, ctx);
    expect(result.content).toContain("WARNING");
    expect(result.content).toContain("days ago");
  });

  it("detects empty vaults", async () => {
    const ctx = makeCtx();
    ctx.provider.glacier.send.mockResolvedValueOnce({
      VaultName: "empty-vault",
      VaultARN: "arn:aws:glacier:us-east-1:123:vaults/empty-vault",
      CreationDate: "2025-01-01T00:00:00Z",
      NumberOfArchives: 0,
      SizeInBytes: 0,
    });

    const result = await glacierVaultInventoryHandler({ vault_name: "empty-vault" }, ctx);
    expect(result.hints.some(h => h.includes("Empty vault"))).toBe(true);
  });
});
