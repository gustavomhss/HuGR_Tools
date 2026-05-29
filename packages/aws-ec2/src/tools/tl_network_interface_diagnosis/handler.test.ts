import { describe, it, expect, vi, afterEach } from "vitest";
import { networkInterfaceDiagnosisHandler } from "./handler.js";

vi.mock("@aws-sdk/client-ec2", () => ({
  EC2Client: vi.fn(function() {}),
  DescribeNetworkInterfacesCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { ec2: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("networkInterfaceDiagnosisHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns ENI diagnosis", async () => {
    const ctx = makeCtx();
    ctx.provider.ec2.send.mockResolvedValueOnce({
      NetworkInterfaces: [
        { NetworkInterfaceId: "eni-001", Status: "in-use", InterfaceType: "interface", PrivateIpAddress: "10.0.1.5", VpcId: "vpc-001", SubnetId: "subnet-001", Attachment: { InstanceId: "i-001" }, Groups: [{ GroupId: "sg-001" }] },
        { NetworkInterfaceId: "eni-002", Status: "available", InterfaceType: "interface", PrivateIpAddress: "10.0.1.6", VpcId: "vpc-001", SubnetId: "subnet-001", Groups: [] },
      ],
    });

    const result = await networkInterfaceDiagnosisHandler({}, ctx);
    expect(result.content).toContain("eni-001");
    expect(result.content).toContain("Detached: 1");
    expect(result.hints.some(h => h.includes("detached"))).toBe(true);
  });

  it("throws noDataError when no ENIs found", async () => {
    const ctx = makeCtx();
    ctx.provider.ec2.send.mockResolvedValueOnce({ NetworkInterfaces: [] });
    await expect(networkInterfaceDiagnosisHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
