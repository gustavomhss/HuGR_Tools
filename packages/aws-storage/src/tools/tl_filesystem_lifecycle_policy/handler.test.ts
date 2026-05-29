import { describe, it, expect, vi, afterEach } from "vitest";
import { filesystemLifecyclePolicyHandler } from "./handler.js";

vi.mock("@aws-sdk/client-efs", () => ({
  EFSClient: vi.fn(function() {}),
  DescribeLifecycleConfigurationCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { efs: { send: vi.fn() } }, user: { id: "test", plan: "enterprise", scopes: [] } } as any;
}

describe("filesystemLifecyclePolicyHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns lifecycle policy details", async () => {
    const ctx = makeCtx();
    ctx.provider.efs.send.mockResolvedValueOnce({
      LifecyclePolicies: [
        { TransitionToIA: "AFTER_30_DAYS" },
        { TransitionToPrimaryStorageClass: "AFTER_1_ACCESS" },
      ],
    });

    const result = await filesystemLifecyclePolicyHandler({ file_system_id: "fs-001" }, ctx);
    expect(result.content).toContain("AFTER_30_DAYS");
    expect(result.content).toContain("AFTER_1_ACCESS");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("warns when no policies configured", async () => {
    const ctx = makeCtx();
    ctx.provider.efs.send.mockResolvedValueOnce({ LifecyclePolicies: [] });

    const result = await filesystemLifecyclePolicyHandler({ file_system_id: "fs-002" }, ctx);
    expect(result.content).toContain("No lifecycle policies configured");
    expect(result.hints.some(h => h.includes("Enable transition"))).toBe(true);
  });

  it("throws on missing file_system_id", async () => {
    const ctx = makeCtx();
    await expect(filesystemLifecyclePolicyHandler({}, ctx)).rejects.toThrow();
  });
});
