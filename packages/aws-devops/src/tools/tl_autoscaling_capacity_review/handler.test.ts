import { describe, it, expect, vi, afterEach } from "vitest";
import { autoscalingCapacityReviewHandler } from "./handler.js";
vi.mock("@aws-sdk/client-auto-scaling", () => ({ AutoScalingClient: vi.fn(function() {}), DescribeAutoScalingGroupsCommand: vi.fn(function() {}) }));
function makeCtx() { return { provider: { codepipeline: { send: vi.fn() }, codebuild: { send: vi.fn() }, ecr: { send: vi.fn() }, ssm: { send: vi.fn() }, autoscaling: { send: vi.fn() }, xray: { send: vi.fn() } }, user: { id: "t", tier: "enterprise" } } as any; }
describe("autoscalingCapacityReviewHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("returns capacity review", async () => {
    const ctx = makeCtx();
    ctx.provider.autoscaling.send.mockResolvedValueOnce({
      AutoScalingGroups: [{ AutoScalingGroupName: "web-asg", MinSize: 2, MaxSize: 10, DesiredCapacity: 4, Instances: [{ InstanceId: "i-1", LifecycleState: "InService", HealthStatus: "Healthy" }] }],
    });
    const r = await autoscalingCapacityReviewHandler({}, ctx);
    expect(r.content).toContain("web-asg");
    expect(r.content).toContain("4");
    expect(r.content).toContain("InService");
  });
  it("throws noDataError when empty", async () => {
    const ctx = makeCtx();
    ctx.provider.autoscaling.send.mockResolvedValueOnce({ AutoScalingGroups: [] });
    await expect(autoscalingCapacityReviewHandler({}, ctx)).rejects.toThrow("No data found");
  });

  it("throws when autoscaling API rejects with error", async () => {
    const ctx = makeCtx();
    ctx.provider.autoscaling.send.mockRejectedValueOnce(new Error("DevOps API error"));
    await expect(autoscalingCapacityReviewHandler({}, ctx)).rejects.toThrow();
  });
});
