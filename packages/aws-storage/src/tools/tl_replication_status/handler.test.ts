import { describe, it, expect, vi, afterEach } from "vitest";
import { replicationStatusHandler } from "./handler.js";

vi.mock("@aws-sdk/client-efs", () => ({
  EFSClient: vi.fn(function() {}),
  DescribeReplicationConfigurationsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { efs: { send: vi.fn() } }, user: { id: "test", plan: "enterprise", scopes: [] } } as any;
}

describe("replicationStatusHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns replication status", async () => {
    const ctx = makeCtx();
    ctx.provider.efs.send.mockResolvedValueOnce({
      Replications: [
        {
          SourceFileSystemId: "fs-001",
          SourceFileSystemRegion: "us-east-1",
          Destinations: [
            { FileSystemId: "fs-002", Region: "eu-west-1", Status: "ENABLED" },
          ],
        },
      ],
    });

    const result = await replicationStatusHandler({}, ctx);
    expect(result.content).toContain("fs-001");
    expect(result.content).toContain("eu-west-1");
    expect(result.content).toContain("ENABLED");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("warns on error replication status", async () => {
    const ctx = makeCtx();
    ctx.provider.efs.send.mockResolvedValueOnce({
      Replications: [
        {
          SourceFileSystemId: "fs-003",
          SourceFileSystemRegion: "us-east-1",
          Destinations: [
            { FileSystemId: "fs-004", Region: "us-west-2", Status: "ERROR" },
          ],
        },
      ],
    });

    const result = await replicationStatusHandler({}, ctx);
    expect(result.hints.some(h => h.includes("error state"))).toBe(true);
  });

  it("throws noDataError when no replications found", async () => {
    const ctx = makeCtx();
    ctx.provider.efs.send.mockResolvedValueOnce({ Replications: [] });
    await expect(replicationStatusHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
