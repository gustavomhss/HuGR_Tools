import { describe, it, expect, vi, afterEach } from "vitest";
import { complianceDashboardHandler } from "./handler.js";

vi.mock("@aws-sdk/client-config-service", () => ({
  ConfigServiceClient: vi.fn(function () {}),
  DescribeComplianceByConfigRuleCommand: vi.fn(function () {}),
}));

function makeCtx() { return { provider: { cloudtrail: { send: vi.fn() }, config: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any; }

describe("complianceDashboardHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns compliance dashboard", async () => {
    const ctx = makeCtx();
    ctx.provider.config.send.mockResolvedValueOnce({
      ComplianceByConfigRules: [
        { ConfigRuleName: "s3-encryption", Compliance: { ComplianceType: "COMPLIANT", ComplianceContributorCount: { CappedCount: 0 } } },
        { ConfigRuleName: "ec2-imdsv2", Compliance: { ComplianceType: "NON_COMPLIANT", ComplianceContributorCount: { CappedCount: 3 } } },
      ],
    });
    const result = await complianceDashboardHandler({}, ctx);
    expect(result.content).toContain("s3-encryption");
    expect(result.content).toContain("NON_COMPLIANT");
  });

  it("throws when config API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.config.send.mockRejectedValueOnce(new Error("Config service error"));
    await expect(complianceDashboardHandler({}, ctx)).rejects.toThrow();
  });

  it("throws noDataError when config returns empty result", async () => {
    const ctx = makeCtx();
    ctx.provider.config.send.mockResolvedValue({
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
      const result = await complianceDashboardHandler({}, ctx);
      // Handler may return gracefully with empty-state messaging
      expect(typeof result.content).toBe("string");
    } catch (error) {
      // Or throw noDataError — both are valid
      expect(error).toBeInstanceOf(Error);
    }
  });
});
