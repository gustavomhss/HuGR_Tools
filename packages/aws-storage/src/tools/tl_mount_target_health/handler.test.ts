import { describe, it, expect, vi, afterEach } from "vitest";
import { mountTargetHealthHandler } from "./handler.js";

vi.mock("@aws-sdk/client-efs", () => ({
  EFSClient: vi.fn(function() {}),
  DescribeMountTargetsCommand: vi.fn(function() {}),
  DescribeMountTargetSecurityGroupsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { efs: { send: vi.fn() } }, user: { id: "test", plan: "enterprise", scopes: [] } } as any;
}

describe("mountTargetHealthHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns mount target details with security groups", async () => {
    const ctx = makeCtx();
    ctx.provider.efs.send
      .mockResolvedValueOnce({
        MountTargets: [
          { MountTargetId: "fsmt-001", AvailabilityZoneName: "us-east-1a", SubnetId: "subnet-1", LifeCycleState: "available", IpAddress: "10.0.1.5" },
          { MountTargetId: "fsmt-002", AvailabilityZoneName: "us-east-1b", SubnetId: "subnet-2", LifeCycleState: "available", IpAddress: "10.0.2.5" },
        ],
      })
      .mockResolvedValueOnce({ SecurityGroups: ["sg-001", "sg-002"] })
      .mockResolvedValueOnce({ SecurityGroups: ["sg-003"] });

    const result = await mountTargetHealthHandler({ file_system_id: "fs-001" }, ctx);
    expect(result.content).toContain("fsmt-001");
    expect(result.content).toContain("us-east-1a");
    expect(result.content).toContain("fsmt-002");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("detects unhealthy mount targets", async () => {
    const ctx = makeCtx();
    ctx.provider.efs.send
      .mockResolvedValueOnce({
        MountTargets: [
          { MountTargetId: "fsmt-003", AvailabilityZoneName: "us-east-1a", SubnetId: "subnet-1", LifeCycleState: "creating", IpAddress: "10.0.1.5" },
        ],
      })
      .mockResolvedValueOnce({ SecurityGroups: ["sg-001"] });

    const result = await mountTargetHealthHandler({ file_system_id: "fs-002" }, ctx);
    expect(result.content).toContain("creating");
    expect(result.content).toContain("Findings");
  });

  it("throws on missing file_system_id", async () => {
    const ctx = makeCtx();
    await expect(mountTargetHealthHandler({}, ctx)).rejects.toThrow();
  });
});
