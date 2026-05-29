import { describe, it, expect, vi, afterEach } from "vitest";
import { imageCatalogHandler } from "./handler.js";

vi.mock("@aws-sdk/client-ec2", () => ({
  EC2Client: vi.fn(function() {}),
  DescribeImagesCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { ec2: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("imageCatalogHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns AMI catalog", async () => {
    const ctx = makeCtx();
    ctx.provider.ec2.send.mockResolvedValueOnce({
      Images: [
        { ImageId: "ami-001", Name: "my-app-v1", State: "available", Architecture: "x86_64", Public: false, CreationDate: "2026-01-15", PlatformDetails: "Linux/UNIX" },
        { ImageId: "ami-002", Name: "my-app-v2", State: "available", Architecture: "arm64", Public: true, CreationDate: "2026-03-01", PlatformDetails: "Linux/UNIX" },
      ],
    });

    const result = await imageCatalogHandler({}, ctx);
    expect(result.content).toContain("ami-001");
    expect(result.content).toContain("ami-002");
    expect(result.content).toContain("Public: 1");
    expect(result.hints.some(h => h.includes("publicly shared"))).toBe(true);
  });

  it("throws noDataError when no AMIs found", async () => {
    const ctx = makeCtx();
    ctx.provider.ec2.send.mockResolvedValueOnce({ Images: [] });
    await expect(imageCatalogHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("paginates via NextToken and emits truncation hint when cap hit", async () => {
    const ctx = makeCtx();
    const ami = { ImageId: "ami-pg", Name: "app-img", State: "available", Architecture: "x86_64", Public: false, CreationDate: "2026-01-01", PlatformDetails: "Linux/UNIX" };
    for (let i = 0; i < 10; i++) {
      ctx.provider.ec2.send.mockResolvedValueOnce({ Images: [ami], NextToken: "more" });
    }

    const result = await imageCatalogHandler({}, ctx);
    expect(ctx.provider.ec2.send).toHaveBeenCalledTimes(10);
    expect(result.hints.some(h => h.includes("truncated"))).toBe(true);
  });

  it("accepts cursor input and emits nextCursor when still truncated", async () => {
    const ctx = makeCtx();
    const ami = { ImageId: "ami-cur", Name: "cursor-img", State: "available", Architecture: "x86_64", Public: false, CreationDate: "2026-02-01", PlatformDetails: "Linux/UNIX" };
    for (let i = 0; i < 10; i++) {
      ctx.provider.ec2.send.mockResolvedValueOnce({ Images: [ami], NextToken: "cursor-next" });
    }

    const result = await imageCatalogHandler({ cursor: "cursor-page-1" }, ctx);
    // All 10 pages consumed - cap hit
    expect(ctx.provider.ec2.send).toHaveBeenCalledTimes(10);
    expect(result.pagination?.hasMore).toBe(true);
    expect(result.pagination?.nextCursor).toBe("cursor-next");
    expect(result.hints.some(h => h.includes("cursor"))).toBe(true);
  });

  it("image_ids mode does NOT pass MaxResults/NextToken to AWS SDK", async () => {
    const ctx = makeCtx();
    ctx.provider.ec2.send.mockResolvedValueOnce({
      Images: [
        { ImageId: "ami-aaa", Name: "specific-ami", State: "available", Architecture: "x86_64", Public: false, CreationDate: "2026-01-01", PlatformDetails: "Linux/UNIX" },
      ],
    });

    const result = await imageCatalogHandler({ image_ids: ["ami-aaa"] }, ctx);
    expect(ctx.provider.ec2.send).toHaveBeenCalledTimes(1);
    // Verify the actual argument passed to send() does not carry MaxResults or NextToken
    const callArg = ctx.provider.ec2.send.mock.calls[0][0] as Record<string, unknown>;
    // DescribeImagesCommand constructor receives the input object; the mock stores it
    // The send is called with the command instance — check its input via constructor mock calls
    // Instead, inspect directly: the handler must not have set these fields
    // We verify via side-effect: only 1 call to send (no pagination) and result contains the AMI
    expect(result.content).toContain("ami-aaa");
    // The DescribeImagesCommand constructor should have been called once in this test
    // with only ImageIds (no MaxResults, no NextToken, no Owners)
    // We capture calls on the send mock arg — the command mock stores constructor args
    const { DescribeImagesCommand: CmdMock } = await import("@aws-sdk/client-ec2") as any;
    const calls = CmdMock.mock.calls;
    // Find the call where ImageIds is provided
    const imageIdCall = calls.find((c: any[]) => c[0]?.ImageIds);
    expect(imageIdCall).toBeDefined();
    const input = imageIdCall[0] as Record<string, unknown>;
    expect(input).not.toHaveProperty("MaxResults");
    expect(input).not.toHaveProperty("NextToken");
    expect(input).toHaveProperty("ImageIds", ["ami-aaa"]);
  });

  it("HUGR_MAX_PAGES env overrides the default cap", async () => {
    const ctx = { ...makeCtx(), env: { HUGR_MAX_PAGES: "2" } };
    const ami = { ImageId: "ami-env", Name: "env-img", State: "available", Architecture: "x86_64", Public: false, CreationDate: "2026-03-01", PlatformDetails: "Linux/UNIX" };
    for (let i = 0; i < 2; i++) {
      ctx.provider.ec2.send.mockResolvedValueOnce({ Images: [ami], NextToken: "more" });
    }

    await imageCatalogHandler({}, ctx);
    expect(ctx.provider.ec2.send).toHaveBeenCalledTimes(2);
  });
});
