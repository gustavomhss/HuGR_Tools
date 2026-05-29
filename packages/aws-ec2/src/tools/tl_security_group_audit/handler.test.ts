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

  it("paginates via NextToken and emits truncation hint when cap hit", async () => {
    const ctx = makeCtx();
    const makePage = (id: string) => ({ SecurityGroups: [{ GroupId: id, GroupName: `sg-${id}`, IpPermissions: [], IpPermissionsEgress: [] }], NextToken: "more" });
    for (let i = 0; i < 10; i++) {
      ctx.provider.ec2.send.mockResolvedValueOnce(makePage(`sg-page${i}`));
    }

    const result = await securityGroupAuditHandler({}, ctx);
    expect(ctx.provider.ec2.send).toHaveBeenCalledTimes(10);
    expect(result.hints.some(h => h.includes("truncated"))).toBe(true);
  });

  it("HUGR_MAX_PAGES env overrides the default cap", async () => {
    const ctx = { ...makeCtx(), env: { HUGR_MAX_PAGES: "2" } };
    const makePage = (id: string) => ({ SecurityGroups: [{ GroupId: id, GroupName: `sg-${id}`, IpPermissions: [], IpPermissionsEgress: [] }], NextToken: "more" });
    for (let i = 0; i < 2; i++) {
      ctx.provider.ec2.send.mockResolvedValueOnce(makePage(`sg-env${i}`));
    }

    await securityGroupAuditHandler({}, ctx);
    expect(ctx.provider.ec2.send).toHaveBeenCalledTimes(2);
  });
});
