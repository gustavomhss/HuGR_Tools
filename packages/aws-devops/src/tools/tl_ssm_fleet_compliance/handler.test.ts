import { describe, it, expect, vi, afterEach } from "vitest";
import { ssmFleetComplianceHandler } from "./handler.js";
vi.mock("@aws-sdk/client-ssm", () => ({ SSMClient: vi.fn(function() {}), DescribeInstanceInformationCommand: vi.fn(function() {}) }));
function makeCtx() { return { provider: { codepipeline: { send: vi.fn() }, codebuild: { send: vi.fn() }, ecr: { send: vi.fn() }, ssm: { send: vi.fn() }, autoscaling: { send: vi.fn() }, xray: { send: vi.fn() } }, user: { id: "t", tier: "enterprise" } } as any; }
describe("ssmFleetComplianceHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("returns fleet compliance", async () => {
    const ctx = makeCtx();
    ctx.provider.ssm.send.mockResolvedValueOnce({ InstanceInformationList: [{ InstanceId: "i-abc123", PingStatus: "Online", AgentVersion: "3.2.1", PlatformName: "Amazon Linux 2023" }] });
    const r = await ssmFleetComplianceHandler({}, ctx);
    expect(r.content).toContain("i-abc123");
    expect(r.content).toContain("Online");
    expect(r.content).toContain("3.2.1");
  });
  it("throws noDataError when empty", async () => {
    const ctx = makeCtx();
    ctx.provider.ssm.send.mockResolvedValueOnce({ InstanceInformationList: [] });
    await expect(ssmFleetComplianceHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("throws when ssm API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.ssm.send.mockRejectedValueOnce(new Error("DevOps API error"));
    await expect(ssmFleetComplianceHandler({}, ctx)).rejects.toThrow();
  });
});
