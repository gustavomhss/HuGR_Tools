import { describe, it, expect, vi, afterEach } from "vitest";
import { containerImageScanHandler } from "./handler.js";

vi.mock("@aws-sdk/client-ecr", () => ({
  ECRClient: vi.fn(function() {}),
  DescribeImageScanFindingsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return {
    provider: {
      codepipeline: { send: vi.fn() },
      codebuild: { send: vi.fn() },
      ecr: { send: vi.fn() },
      ssm: { send: vi.fn() },
      autoscaling: { send: vi.fn() },
      xray: { send: vi.fn() },
    },
    user: { id: "test", tier: "enterprise" },
  } as any;
}

describe("containerImageScanHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns scan findings", async () => {
    const ctx = makeCtx();
    ctx.provider.ecr.send.mockResolvedValueOnce({
      imageScanFindings: {
        findings: [{ name: "CVE-2026-0001", severity: "HIGH", description: "Buffer overflow" }],
        findingSeverityCounts: { HIGH: 1, MEDIUM: 3 },
      },
    });

    const result = await containerImageScanHandler({ repository_name: "my-app" }, ctx);
    expect(result.content).toContain("CVE-2026-0001");
    expect(result.content).toContain("HIGH");
  });

  it("throws on missing repository_name", async () => {
    const ctx = makeCtx();
    await expect(containerImageScanHandler({}, ctx)).rejects.toThrow();
  });

  it("throws when ecr API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.ecr.send.mockRejectedValueOnce(new Error("DevOps API error"));
    await expect(containerImageScanHandler({ repository_name: "my-app" }, ctx)).rejects.toThrow();
  });
});
