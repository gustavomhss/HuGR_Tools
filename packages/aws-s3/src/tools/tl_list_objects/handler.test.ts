import { describe, it, expect, vi, afterEach } from "vitest";
import { listObjectsHandler } from "./handler.js";

vi.mock("@aws-sdk/client-s3", () => ({
  S3Client: vi.fn(function() {}),
  ListObjectsV2Command: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { s3: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("listObjectsHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns objects with storage distribution", async () => {
    const ctx = makeCtx();
    ctx.provider.s3.send.mockResolvedValueOnce({
      Contents: [
        { Key: "data/file1.csv", Size: 1048576, StorageClass: "STANDARD", LastModified: new Date("2024-06-01") },
        { Key: "data/file2.csv", Size: 2097152, StorageClass: "STANDARD", LastModified: new Date("2024-06-02") },
        { Key: "archive/old.zip", Size: 5242880, StorageClass: "GLACIER", LastModified: new Date("2023-01-01") },
      ],
      KeyCount: 3,
      IsTruncated: false,
    });

    const result = await listObjectsHandler({ bucket: "my-bucket" }, ctx);
    expect(result.content).toContain("file1.csv");
    expect(result.content).toContain("STANDARD: 2");
    expect(result.content).toContain("GLACIER: 1");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws noDataError when no objects", async () => {
    const ctx = makeCtx();
    ctx.provider.s3.send.mockResolvedValueOnce({ Contents: [], KeyCount: 0 });

    await expect(listObjectsHandler({ bucket: "empty-bucket" }, ctx)).rejects.toThrow("No data found");
  });

  it("validates bucket is required", async () => {
    const ctx = makeCtx();
    await expect(listObjectsHandler({}, ctx)).rejects.toThrow("Bucket name");
  });

  it("indicates truncation in hints", async () => {
    const ctx = makeCtx();
    ctx.provider.s3.send.mockResolvedValueOnce({
      Contents: [
        { Key: "file.txt", Size: 100, StorageClass: "STANDARD", LastModified: new Date() },
      ],
      KeyCount: 1,
      IsTruncated: true,
    });

    const result = await listObjectsHandler({ bucket: "my-bucket" }, ctx);
    expect(result.content).toContain("Truncated: yes");
    expect(result.hints.some(h => h.includes("truncated"))).toBe(true);
  });
});
