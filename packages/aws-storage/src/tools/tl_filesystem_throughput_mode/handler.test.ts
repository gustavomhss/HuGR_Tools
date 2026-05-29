import { describe, it, expect, vi, afterEach } from "vitest";
import { filesystemThroughputModeHandler } from "./handler.js";

vi.mock("@aws-sdk/client-efs", () => ({
  EFSClient: vi.fn(function() {}),
  DescribeFileSystemsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { efs: { send: vi.fn() } }, user: { id: "test", plan: "enterprise", scopes: [] } } as any;
}

describe("filesystemThroughputModeHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns throughput analysis for file systems", async () => {
    const ctx = makeCtx();
    ctx.provider.efs.send.mockResolvedValueOnce({
      FileSystems: [
        {
          FileSystemId: "fs-001",
          ThroughputMode: "bursting",
          PerformanceMode: "generalPurpose",
          SizeInBytes: { Value: 107374182400 },
          Tags: [{ Key: "Name", Value: "large-efs" }],
        },
        {
          FileSystemId: "fs-002",
          ThroughputMode: "elastic",
          PerformanceMode: "generalPurpose",
          SizeInBytes: { Value: 1073741824 },
          Tags: [],
        },
      ],
    });

    const result = await filesystemThroughputModeHandler({}, ctx);
    expect(result.content).toContain("bursting");
    expect(result.content).toContain("elastic");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("detects small bursting file systems", async () => {
    const ctx = makeCtx();
    ctx.provider.efs.send.mockResolvedValueOnce({
      FileSystems: [
        {
          FileSystemId: "fs-tiny",
          ThroughputMode: "bursting",
          PerformanceMode: "generalPurpose",
          SizeInBytes: { Value: 104857600 }, // ~100MB
          Tags: [],
        },
      ],
    });

    const result = await filesystemThroughputModeHandler({}, ctx);
    expect(result.content).toContain("Findings");
    expect(result.content).toContain("burst credit");
  });

  it("throws noDataError when no file systems found", async () => {
    const ctx = makeCtx();
    ctx.provider.efs.send.mockResolvedValueOnce({ FileSystems: [] });
    await expect(filesystemThroughputModeHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
