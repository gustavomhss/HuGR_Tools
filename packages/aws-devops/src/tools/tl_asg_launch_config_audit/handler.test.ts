import { describe, it, expect, vi, afterEach } from "vitest";
import { asgLaunchConfigAuditHandler } from "./handler.js";
vi.mock("@aws-sdk/client-auto-scaling", () => ({ AutoScalingClient: vi.fn(function() {}), DescribeAutoScalingGroupsCommand: vi.fn(function() {}) }));
function makeCtx() { return { provider: { codepipeline: { send: vi.fn() }, codebuild: { send: vi.fn() }, ecr: { send: vi.fn() }, ssm: { send: vi.fn() }, autoscaling: { send: vi.fn() }, xray: { send: vi.fn() } }, user: { id: "t", tier: "enterprise" } } as any; }
describe("asgLaunchConfigAuditHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("returns launch config audit", async () => {
    const ctx = makeCtx();
    ctx.provider.autoscaling.send.mockResolvedValueOnce({ AutoScalingGroups: [{ AutoScalingGroupName: "web-asg", LaunchTemplate: { LaunchTemplateName: "web-lt", Version: "$Latest" } }] });
    const r = await asgLaunchConfigAuditHandler({}, ctx);
    expect(r.content).toContain("web-asg");
    expect(r.content).toContain("web-lt");
  });
});
