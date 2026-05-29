import { describe, it, expect, vi, afterEach } from "vitest";
import { instanceHealthTriageHandler } from "./handler.js";

vi.mock("@aws-sdk/client-ec2", () => ({
  EC2Client: vi.fn(function() {}),
  DescribeInstancesCommand: vi.fn(function() {}),
  DescribeInstanceStatusCommand: vi.fn(function() {}),
  DescribeVolumesCommand: vi.fn(function() {}),
  DescribeSecurityGroupsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { ec2: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("instanceHealthTriageHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns detailed instance health", async () => {
    const ctx = makeCtx();
    ctx.provider.ec2.send
      .mockResolvedValueOnce({
        Reservations: [{
          Instances: [{
            InstanceId: "i-001", InstanceType: "t3.medium", State: { Name: "running" },
            Placement: { AvailabilityZone: "us-east-1a" },
            PrivateIpAddress: "10.0.1.5", PublicIpAddress: "54.1.2.3",
            VpcId: "vpc-001", SubnetId: "subnet-001",
            LaunchTime: new Date("2026-01-01"),
            Tags: [{ Key: "Name", Value: "web-server" }],
            BlockDeviceMappings: [{ Ebs: { VolumeId: "vol-001" } }],
            SecurityGroups: [{ GroupId: "sg-001" }],
          }],
        }],
      })
      .mockResolvedValueOnce({
        InstanceStatuses: [{
          InstanceId: "i-001",
          SystemStatus: { Status: "ok", Details: [] },
          InstanceStatus: { Status: "ok", Details: [] },
        }],
      })
      .mockResolvedValueOnce({ Volumes: [{ VolumeId: "vol-001", Size: 50, VolumeType: "gp3", State: "in-use", Encrypted: true, Iops: 3000 }] })
      .mockResolvedValueOnce({ SecurityGroups: [{ GroupId: "sg-001", GroupName: "web-sg", IpPermissions: [], IpPermissionsEgress: [] }] });

    const result = await instanceHealthTriageHandler({ instance_id: "i-001" }, ctx);
    expect(result.content).toContain("web-server");
    expect(result.content).toContain("running");
    expect(result.content).toContain("HEALTHY");
    expect(result.hints.length).toBeGreaterThan(0);
  });

  it("throws on missing instance_id", async () => {
    const ctx = makeCtx();
    await expect(instanceHealthTriageHandler({}, ctx)).rejects.toThrow();
  });
});
