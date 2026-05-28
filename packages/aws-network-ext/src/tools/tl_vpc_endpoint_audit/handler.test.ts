import { describe, it, expect, vi, afterEach } from "vitest";
import { vpcEndpointAuditHandler } from "./handler.js";

vi.mock("@aws-sdk/client-ec2", () => ({
  EC2Client: vi.fn(function() {}),
  DescribeVpcEndpointsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return {
    provider: {
      ec2: { send: vi.fn() },
      directconnect: { send: vi.fn() },
      globalaccelerator: { send: vi.fn() },
    },
    user: { id: "test", tier: "enterprise" },
    clock: { now: () => new Date() },
  } as any;
}

describe("vpcEndpointAuditHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns formatted output with gateway and interface endpoints", async () => {
    const ctx = makeCtx();
    ctx.provider.ec2.send.mockResolvedValueOnce({
      VpcEndpoints: [
        {
          VpcEndpointId: "vpce-gw-001",
          VpcId: "vpc-111",
          ServiceName: "com.amazonaws.us-east-1.s3",
          State: "available",
          VpcEndpointType: "Gateway",
          PrivateDnsEnabled: false,
          PolicyDocument: '{"Statement":[]}',
          RouteTableIds: ["rtb-aaa", "rtb-bbb"],
        },
        {
          VpcEndpointId: "vpce-if-002",
          VpcId: "vpc-111",
          ServiceName: "com.amazonaws.us-east-1.execute-api",
          State: "available",
          VpcEndpointType: "Interface",
          PrivateDnsEnabled: true,
          SubnetIds: ["subnet-111", "subnet-222"],
          Groups: [{ GroupId: "sg-001" }],
        },
      ],
    });

    const result = await vpcEndpointAuditHandler({}, ctx);
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("vpce-gw-001");
    expect(result.content).toContain("vpce-if-002");
    expect(result.content).toContain("Gateway: 1");
    expect(result.content).toContain("Interface: 1");
    expect(result.content).toContain("custom policy attached");
    expect(result.content).toContain("rtb-aaa");
    expect(result.content).toContain("subnet-111");
    expect(result.content).toContain("sg-001");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("filters by vpc_id when provided", async () => {
    const ctx = makeCtx();
    ctx.provider.ec2.send.mockResolvedValueOnce({
      VpcEndpoints: [{
        VpcEndpointId: "vpce-filtered",
        VpcId: "vpc-specific",
        ServiceName: "com.amazonaws.us-east-1.s3",
        State: "available",
        VpcEndpointType: "Gateway",
      }],
    });

    const result = await vpcEndpointAuditHandler({ vpc_id: "vpc-specific" }, ctx);
    expect(result.content).toContain("vpce-filtered");
  });

  it("shows default policy when no PolicyDocument", async () => {
    const ctx = makeCtx();
    ctx.provider.ec2.send.mockResolvedValueOnce({
      VpcEndpoints: [{
        VpcEndpointId: "vpce-nopolicy",
        VpcId: "vpc-111",
        ServiceName: "com.amazonaws.us-east-1.dynamodb",
        State: "available",
        VpcEndpointType: "Gateway",
        PolicyDocument: "",
      }],
    });

    const result = await vpcEndpointAuditHandler({}, ctx);
    expect(result.content).toContain("default (full access)");
  });

  it("throws noDataError when no endpoints", async () => {
    const ctx = makeCtx();
    ctx.provider.ec2.send.mockResolvedValueOnce({ VpcEndpoints: [] });
    await expect(vpcEndpointAuditHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
