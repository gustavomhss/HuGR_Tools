import { describe, it, expect, vi, afterEach } from "vitest";
import { firewallManagerPolicyAuditHandler } from "./handler.js";
vi.mock("@aws-sdk/client-fms", () => ({ FMSClient: vi.fn(function () {}), ListPoliciesCommand: vi.fn(function () {}), GetPolicyCommand: vi.fn(function () {}), ListComplianceStatusCommand: vi.fn(function () {}) }));
function makeCtx() { return { provider: { detective: { send: vi.fn() }, fms: { send: vi.fn() }, macie: { send: vi.fn() }, sso: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any; }
describe("firewallManagerPolicyAuditHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("lists policies and shows compliance for single policy", async () => {
    const ctx = makeCtx();
    ctx.provider.fms.send
      .mockResolvedValueOnce({ PolicyList: [{ PolicyId: "pol-1", PolicyName: "WAF Protection", SecurityServiceType: "WAF", RemediationEnabled: true, ResourceType: "AWS::ElasticLoadBalancingV2::LoadBalancer" }] })
      .mockResolvedValueOnce({ Policy: { PolicyName: "WAF Protection", SecurityServicePolicyData: { Type: "WAF" }, RemediationEnabled: true, ExcludeResourceTags: false } })
      .mockResolvedValueOnce({ PolicyComplianceStatusList: [
        { MemberAccount: "111222333", EvaluationResults: [{ ComplianceStatus: "COMPLIANT", ViolatorCount: 0 }] },
        { MemberAccount: "444555666", EvaluationResults: [{ ComplianceStatus: "NON_COMPLIANT", ViolatorCount: 3 }] },
      ] });
    const result = await firewallManagerPolicyAuditHandler({}, ctx);
    expect(result.content).toContain("Firewall Manager Policies");
    expect(result.content).toContain("WAF Protection");
    expect(result.content).toContain("COMPLIANT");
    expect(result.content).toContain("NON_COMPLIANT");
    expect(result.content).toContain("1 non-compliant");
  });
  it("warns about policies without auto-remediation", async () => {
    const ctx = makeCtx();
    ctx.provider.fms.send
      .mockResolvedValueOnce({ PolicyList: [
        { PolicyId: "pol-1", PolicyName: "No Remediation", SecurityServiceType: "SECURITY_GROUPS_COMMON", RemediationEnabled: false, ResourceType: "AWS::EC2::Instance" },
        { PolicyId: "pol-2", PolicyName: "With Remediation", SecurityServiceType: "WAF", RemediationEnabled: true, ResourceType: "AWS::CloudFront::Distribution" },
      ] });
    const result = await firewallManagerPolicyAuditHandler({}, ctx);
    expect(result.content).toContain("WARNING: 1 policy(ies) without auto-remediation");
  });
  it("throws noDataError when no policies", async () => {
    const ctx = makeCtx();
    ctx.provider.fms.send.mockResolvedValueOnce({ PolicyList: [] });
    await expect(firewallManagerPolicyAuditHandler({}, ctx)).rejects.toThrow("No data found");
  });
  it("fetches detail when policy_id is explicitly provided", async () => {
    const ctx = makeCtx();
    ctx.provider.fms.send
      .mockResolvedValueOnce({ PolicyList: [
        { PolicyId: "pol-1", PolicyName: "P1", SecurityServiceType: "WAF", RemediationEnabled: true, ResourceType: "AWS::ELB" },
        { PolicyId: "pol-2", PolicyName: "P2", SecurityServiceType: "SG", RemediationEnabled: false, ResourceType: "AWS::EC2" },
      ] })
      .mockResolvedValueOnce({ Policy: { PolicyName: "P2", SecurityServicePolicyData: { Type: "SECURITY_GROUPS_COMMON" }, RemediationEnabled: false, ExcludeResourceTags: true } })
      .mockResolvedValueOnce({ PolicyComplianceStatusList: [] });
    const result = await firewallManagerPolicyAuditHandler({ policy_id: "pol-2" }, ctx);
    expect(result.content).toContain("Policy Detail: P2");
    expect(result.content).toContain("DISABLED");
  });
});
