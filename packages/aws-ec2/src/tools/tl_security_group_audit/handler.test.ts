import { describe, it, expect, vi, afterEach } from "vitest";
import { securityGroupAuditHandler } from "./handler.js";

vi.mock("@aws-sdk/client-ec2", () => ({
  EC2Client: vi.fn(function() {}),
  DescribeSecurityGroupsCommand: vi.fn(function() {}),
}));

function makeCtx() {
  return { provider: { ec2: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any;
}

describe("securityGroupAuditHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns security group audit with findings", async () => {
    const ctx = makeCtx();
    ctx.provider.ec2.send.mockResolvedValueOnce({
      SecurityGroups: [
        {
          GroupId: "sg-001", GroupName: "web-sg", VpcId: "vpc-001",
          IpPermissions: [
            { FromPort: 22, ToPort: 22, IpProtocol: "tcp", IpRanges: [{ CidrIp: "0.0.0.0/0" }], Ipv6Ranges: [] },
            { FromPort: 443, ToPort: 443, IpProtocol: "tcp", IpRanges: [{ CidrIp: "0.0.0.0/0" }], Ipv6Ranges: [] },
          ],
          IpPermissionsEgress: [
            { IpProtocol: "-1", IpRanges: [{ CidrIp: "0.0.0.0/0" }] },
          ],
        },
      ],
    });

    const result = await securityGroupAuditHandler({}, ctx);
    expect(result.content).toContain("sg-001");
    expect(result.content).toContain("SSH");
    expect(result.content).toContain("Findings");
    expect(result.hints.some(h => h.includes("HIGH"))).toBe(true);
  });

  it("returns clean report when no findings", async () => {
    const ctx = makeCtx();
    ctx.provider.ec2.send.mockResolvedValueOnce({
      SecurityGroups: [
        { GroupId: "sg-clean", GroupName: "restricted-sg", IpPermissions: [{ FromPort: 443, ToPort: 443, IpRanges: [{ CidrIp: "10.0.0.0/8" }], Ipv6Ranges: [] }], IpPermissionsEgress: [] },
      ],
    });

    const result = await securityGroupAuditHandler({}, ctx);
    expect(result.content).toContain("No security findings");
  });

  it("throws noDataError when no SGs found", async () => {
    const ctx = makeCtx();
    ctx.provider.ec2.send.mockResolvedValueOnce({ SecurityGroups: [] });
    await expect(securityGroupAuditHandler({}, ctx)).rejects.toThrow("No data found");
  });
});
