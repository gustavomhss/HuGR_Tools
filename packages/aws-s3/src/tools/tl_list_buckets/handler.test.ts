import { describe, it, expect, vi, afterEach } from "vitest";
import { listBucketsHandler } from "./handler.js";

vi.mock("@aws-sdk/client-s3", () => ({
  S3Client: vi.fn(function() {}),
  ListBucketsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { s3: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("listBucketsHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns bucket list", async () => {
    const ctx = makeCtx();
    ctx.provider.s3.send.mockResolvedValueOnce({
      Buckets: [
        { Name: "my-app-data", CreationDate: new Date("2024-01-15") },
        { Name: "my-app-logs", CreationDate: new Date("2024-03-20") },
        { Name: "other-bucket", CreationDate: new Date("2023-06-10") },
      ],
    });

    const result = await listBucketsHandler({}, ctx);
    expect(result.content).toContain("my-app-data");
    expect(result.content).toContain("my-app-logs");
    expect(result.content).toContain("other-bucket");
    expect(result.content).toContain("S3 Buckets (3)");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("filters by prefix", async () => {
    const ctx = makeCtx();
    ctx.provider.s3.send.mockResolvedValueOnce({
      Buckets: [
        { Name: "my-app-data", CreationDate: new Date("2024-01-15") },
        { Name: "my-app-logs", CreationDate: new Date("2024-03-20") },
        { Name: "other-bucket", CreationDate: new Date("2023-06-10") },
      ],
    });

    const result = await listBucketsHandler({ prefix_filter: "my-app" }, ctx);
    expect(result.content).toContain("my-app-data");
    expect(result.content).toContain("my-app-logs");
    expect(result.content).not.toContain("other-bucket");
  });

  it("throws noDataError when no buckets", async () => {
    const ctx = makeCtx();
    ctx.provider.s3.send.mockResolvedValueOnce({ Buckets: [] });

    await expect(listBucketsHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
