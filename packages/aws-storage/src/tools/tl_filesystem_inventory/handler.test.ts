import { describe, it, expect, vi, afterEach } from "vitest";
import { filesystemInventoryHandler } from "./handler.js";

vi.mock("@aws-sdk/client-efs", () => ({
  EFSClient: vi.fn(function() {}),
  DescribeFileSystemsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { efs: { send: vi.fn() } }, user: { id: "test", plan: "enterprise", scopes: [] } } as any;
}

describe("filesystemInventoryHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns inventory for file systems", async () => {
    const ctx = makeCtx();
    ctx.provider.efs.send.mockResolvedValueOnce({
      FileSystems: [
        {
          FileSystemId: "fs-001",
          LifeCycleState: "available",
          SizeInBytes: { Value: 1073741824 },
          ThroughputMode: "bursting",
          PerformanceMode: "generalPurpose",
          Encrypted: true,
          NumberOfMountTargets: 3,
          Tags: [{ Key: "Name", Value: "prod-efs" }],
        },
        {
          FileSystemId: "fs-002",
          LifeCycleState: "available",
          SizeInBytes: { Value: 5368709120 },
          ThroughputMode: "elastic",
          PerformanceMode: "generalPurpose",
          Encrypted: false,
          NumberOfMountTargets: 1,
          Tags: [],
        },
      ],
    });

    const result = await filesystemInventoryHandler({}, ctx);
    expect(result.content).toContain("fs-001");
    expect(result.content).toContain("prod-efs");
    expect(result.content).toContain("fs-002");
    expect(result.hints.length).toBeGreaterThan(0);
    expect(result.hints.some(h => h.includes("NOT encrypted"))).toBe(true);
  });

  it("throws noDataError when no file systems found", async () => {
    const ctx = makeCtx();
    ctx.provider.efs.send.mockResolvedValueOnce({ FileSystems: [] });

    await expect(filesystemInventoryHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
