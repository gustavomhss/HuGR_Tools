import { describe, it, expect, vi, afterEach } from "vitest";
import { remediationStatusHandler } from "./handler.js";
vi.mock("@aws-sdk/client-config-service", () => ({ ConfigServiceClient: vi.fn(function () {}), DescribeRemediationExecutionStatusCommand: vi.fn(function () {}) }));
function makeCtx() { return { provider: { cloudtrail: { send: vi.fn() }, config: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any; }
describe("remediationStatusHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("returns remediation execution statuses", async () => {
    const ctx = makeCtx();
    ctx.provider.config.send.mockResolvedValueOnce({ RemediationExecutionStatuses: [{ ResourceKey: { resourceId: "i-123" }, State: "SUCCEEDED", StepDetails: [{}], InvocationTime: new Date("2026-01-01") }] });
    const result = await remediationStatusHandler({ rule_name: "ec2-rule" }, ctx);
    expect(result.content).toContain("i-123");
    expect(result.content).toContain("SUCCEEDED");
  });
  it("throws on missing rule_name", async () => { const ctx = makeCtx(); await expect(remediationStatusHandler({}, ctx)).rejects.toThrow(); });

  it("throws when config API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.config.send.mockRejectedValueOnce(new Error("Config service error"));
    await expect(remediationStatusHandler({ rule_name: "ec2-rule" }, ctx)).rejects.toThrow();
  });
});
