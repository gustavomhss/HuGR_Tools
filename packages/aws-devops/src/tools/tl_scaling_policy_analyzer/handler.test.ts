import { describe, it, expect, vi, afterEach } from "vitest";
import { scalingPolicyAnalyzerHandler } from "./handler.js";
vi.mock("@aws-sdk/client-auto-scaling", () => ({ AutoScalingClient: vi.fn(function() {}), DescribePoliciesCommand: vi.fn(function() {}) }));
function makeCtx() { return { provider: { codepipeline: { send: vi.fn() }, codebuild: { send: vi.fn() }, ecr: { send: vi.fn() }, ssm: { send: vi.fn() }, autoscaling: { send: vi.fn() }, xray: { send: vi.fn() } }, user: { id: "t", tier: "enterprise" } } as any; }
describe("scalingPolicyAnalyzerHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("returns policy analysis", async () => {
    const ctx = makeCtx();
    ctx.provider.autoscaling.send.mockResolvedValueOnce({ ScalingPolicies: [{ PolicyName: "cpu-target-tracking", PolicyType: "TargetTrackingScaling", TargetTrackingConfiguration: { TargetValue: 70 } }] });
    const r = await scalingPolicyAnalyzerHandler({ auto_scaling_group_name: "web-asg" }, ctx);
    expect(r.content).toContain("cpu-target-tracking");
    expect(r.content).toContain("TargetTrackingScaling");
    expect(r.content).toContain("70");
  });
  it("throws on missing auto_scaling_group_name", async () => {
    await expect(scalingPolicyAnalyzerHandler({}, makeCtx())).rejects.toThrow();
  });

  it("throws when autoscaling API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.autoscaling.send.mockRejectedValueOnce(new Error("DevOps API error"));
    await expect(scalingPolicyAnalyzerHandler({ auto_scaling_group_name: "web-asg" }, ctx)).rejects.toThrow();
  });
});
