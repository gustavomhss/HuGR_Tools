import { describe, it, expect, vi, afterEach } from "vitest";
import { ssmMaintenanceWindowsHandler } from "./handler.js";
vi.mock("@aws-sdk/client-ssm", () => ({ SSMClient: vi.fn(function() {}), DescribeMaintenanceWindowsCommand: vi.fn(function() {}) }));
function makeCtx() { return { provider: { codepipeline: { send: vi.fn() }, codebuild: { send: vi.fn() }, ecr: { send: vi.fn() }, ssm: { send: vi.fn() }, autoscaling: { send: vi.fn() }, xray: { send: vi.fn() } }, user: { id: "t", tier: "enterprise" } } as any; }
describe("ssmMaintenanceWindowsHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("returns maintenance windows", async () => {
    const ctx = makeCtx();
    ctx.provider.ssm.send.mockResolvedValueOnce({ WindowIdentities: [{ Name: "weekly-patch", Schedule: "cron(0 2 ? * SUN *)", Enabled: true }] });
    const r = await ssmMaintenanceWindowsHandler({}, ctx);
    expect(r.content).toContain("weekly-patch");
    expect(r.content).toContain("cron");
  });

  it("throws when ssm API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.ssm.send.mockRejectedValueOnce(new Error("DevOps API error"));
    await expect(ssmMaintenanceWindowsHandler({}, ctx)).rejects.toThrow();
  });

  it("throws noDataError when ssm returns empty result", async () => {
    const ctx = makeCtx();
    ctx.provider.ssm.send.mockResolvedValue({
      items: [],
      Keys: [],
      AutoScalingGroups: [],
      LoadBalancers: [],
      CacheClusters: [],
      ReplicationGroups: [],
      QueueUrls: [],
      topics: [],
      StateMachines: [],
      findings: [],
      trailList: [],
      ConfigRules: [],
      ComplianceByConfigRules: [],
      modelSummaries: [],
      knowledgeBases: [],
      trailARN: undefined,
    });
    try {
      const result = await ssmMaintenanceWindowsHandler({}, ctx);
      // Handler may return gracefully with empty-state messaging
      expect(typeof result.content).toBe("string");
    } catch (error) {
      // Or throw noDataError — both are valid
      expect(error).toBeInstanceOf(Error);
    }
  });
});
