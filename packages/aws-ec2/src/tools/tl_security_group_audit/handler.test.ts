import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { mockClient } from "aws-sdk-client-mock";
import {
  EC2Client, DescribeSecurityGroupsCommand, DescribeNetworkInterfacesCommand, DescribeFlowLogsCommand, DescribeStaleSecurityGroupsCommand,
} from "@aws-sdk/client-ec2";
import { CloudWatchLogsClient, StartQueryCommand, GetQueryResultsCommand } from "@aws-sdk/client-cloudwatch-logs";
import { InMemoryMemoryStore, extractEnvelope, allSkillRules } from "@hugr-datadog/shared/protocol";
import { securityGroupAuditHandler } from "./handler.js";
import { classifyCidr, classifyPorts, ADMIN_PORTS, DATA_PORTS } from "./score.js";
import { meta } from "./meta.js";
import { skill } from "./skill.js";

const NOW = Date.parse("2026-12-08T18:00:00Z");
const ec2Mock = mockClient(EC2Client);
const logsMock = mockClient(CloudWatchLogsClient);
const OWNER = "123456789012";

const SGS = [
  { GroupId: "sg-0000000web", GroupName: "web", VpcId: "vpc-00000001", OwnerId: OWNER, IpPermissions: [
    { IpProtocol: "tcp", FromPort: 22, ToPort: 22, IpRanges: [{ CidrIp: "0.0.0.0/0" }] },
    { IpProtocol: "tcp", FromPort: 443, ToPort: 443, IpRanges: [{ CidrIp: "0.0.0.0/0" }], Ipv6Ranges: [{ CidrIpv6: "::/0" }] },
    { IpProtocol: "tcp", FromPort: 5432, ToPort: 5432, IpRanges: [{ CidrIp: "0.0.0.0/0" }] },
    { IpProtocol: "tcp", FromPort: 8080, ToPort: 8080, UserIdGroupPairs: [{ GroupId: "sg-0000000ext", UserId: "999999999999" }] },
  ], IpPermissionsEgress: [{ IpProtocol: "-1", IpRanges: [{ CidrIp: "0.0.0.0/0" }] }] },
  { GroupId: "sg-0000000app", GroupName: "app", VpcId: "vpc-00000001", OwnerId: OWNER, IpPermissions: [
    { IpProtocol: "-1", IpRanges: [{ CidrIp: "10.0.0.0/8" }] },
    { IpProtocol: "tcp", FromPort: 0, ToPort: 65535, IpRanges: [{ CidrIp: "198.51.0.0/16" }] },
  ] },
  { GroupId: "sg-0000000old", GroupName: "legacy-rdp", VpcId: "vpc-00000001", OwnerId: OWNER, IpPermissions: [
    { IpProtocol: "tcp", FromPort: 3389, ToPort: 3389, IpRanges: [{ CidrIp: "0.0.0.0/0" }] },
  ] },
  { GroupId: "sg-000000dflt", GroupName: "default", VpcId: "vpc-00000001", OwnerId: OWNER, IpPermissions: [
    { IpProtocol: "-1", UserIdGroupPairs: [{ GroupId: "sg-000000dflt", UserId: OWNER }] },
  ] },
];
const ENIS = [
  { NetworkInterfaceId: "eni-00000pub", Groups: [{ GroupId: "sg-0000000web" }], Association: { PublicIp: "54.1.2.3" }, Attachment: { InstanceId: "i-00000000web" }, SubnetId: "subnet-0000001", VpcId: "vpc-00000001", InterfaceType: "interface" },
  { NetworkInterfaceId: "eni-0000priv", Groups: [{ GroupId: "sg-0000000app" }, { GroupId: "sg-000000dflt" }], Attachment: { InstanceId: "i-00000000app" }, SubnetId: "subnet-0000002", VpcId: "vpc-00000001", InterfaceType: "interface" },
];

function ctx(store = new InMemoryMemoryStore(), logs = true) {
  return {
    provider: { ec2: new EC2Client({ region: "us-east-1" }), logs: logs ? new CloudWatchLogsClient({ region: "us-east-1" }) : undefined, region: "us-east-1" },
    user: { id: "u", tier: "enterprise" },
    clock: { now: () => NOW },
    env: { HUGR_MEMORY_STORE: store, HUGR_AWS_RETRY_BASE_MS: "0", HUGR_FLOWLOG_POLL_MS: "0" },
  } as any; // test double for ToolContext<EC2Provider>
}

function happyFlowLogs() {
  ec2Mock.on(DescribeFlowLogsCommand).resolves({ FlowLogs: [{ FlowLogId: "fl-1", ResourceId: "vpc-00000001", LogDestinationType: "cloud-watch-logs", LogGroupName: "/vpc/flow", FlowLogStatus: "ACTIVE" }] } as any);
  logsMock.on(StartQueryCommand).resolves({ queryId: "q-1" });
  logsMock.on(GetQueryResultsCommand).resolvesOnce({ status: "Running" } as any).resolves({ status: "Complete", results: [[
    { field: "interfaceId", value: "eni-00000pub" }, { field: "dstPort", value: "22" }, { field: "hits", value: "512" }, { field: "srcs", value: "41" }, { field: "first_seen", value: "2026-12-07 03:14:00.000" },
  ]] } as any);
}

describe("aws_ec2_security_group_audit", () => {
  beforeEach(() => { ec2Mock.reset(); logsMock.reset(); });

  it("scores exposure with ENI + flow-log joins: N permissive rules, residual risk, onset from first public flow", async () => {
    ec2Mock.on(DescribeSecurityGroupsCommand).resolves({ SecurityGroups: SGS } as any);
    ec2Mock.on(DescribeNetworkInterfacesCommand).resolves({ NetworkInterfaces: ENIS } as any);
    ec2Mock.on(DescribeStaleSecurityGroupsCommand).resolves({ StaleSecurityGroupSet: [] } as any);
    happyFlowLogs();
    const res = await securityGroupAuditHandler({ vpc_id: "vpc-00000001" }, ctx());
    const env = meta.outputSchema.parse(extractEnvelope(res.content));

    expect(env.decision.verdict).toBe("critical_exposure");
    expect(env.decision.counts.permissive_rules).toBe(4); // 22, 5432 (web) + 0-65535 /16 (app) + 3389 (unused)
    expect(env.decision.counts.critical_rules).toBe(2);
    expect(env.decision.headline).toMatch(/^4 rules overly permissive \(2 critical\) across 3 SGs — risk \d+\/100, residual risk \d+\/100/);
    expect(env.decision.counts.residual_risk).toBeLessThan(env.decision.score);
    const ssh = env.findings.rules.find((r) => r.from_port === 22)!;
    expect(ssh.traffic).toMatchObject({ observed: true, hits: 512, distinct_sources: 41 });
    expect(ssh.risk).toBe(100);
    const pg = env.findings.rules.find((r) => r.from_port === 5432)!;
    expect(pg.traffic.observed).toBe(false); // flow logs cover the ENI, no public hits → idle
    expect(env.onset.first_breach_at).toBe("2026-12-07T03:14:00.000Z");
    expect(env.onset.source).toBe("vpc_flow_logs");
    expect(env.findings.unused_groups).toEqual(["sg-0000000old"]);
    expect(env.findings.cross_references.some((r) => r.cross_account)).toBe(true);
    expect(env.impact.blast_radius).toMatchObject({ internet_exposed_enis: 1, internet_exposed_instances: 1, public_ips: 1 });
    expect(env.next_actions[0]!.command).toContain("revoke-security-group-ingress --group-id sg-0000000web");
    expect(env.next_actions[0]!.command).toContain('"FromPort":22');
    const after = env.next_actions.map((a) => a.expected_score_after).filter((x): x is number => x !== undefined);
    expect([...after].sort((a, b) => b - a)).toEqual(after); // cumulative residual only goes down
    expect(env.skill.rules.some((r) => r.startsWith("SSH/RDP open"))).toBe(true);
    expect(env.skill.rules.some((r) => r.startsWith("Public traffic was observed"))).toBe(true);
    expect(env.degraded).toHaveLength(0);
    console.log("[fixture:sg]", env.decision.headline);
  });

  it("memory: second run after a fix reports resolved items and an improving trend", async () => {
    const store = new InMemoryMemoryStore();
    ec2Mock.on(DescribeSecurityGroupsCommand).resolves({ SecurityGroups: SGS } as any);
    ec2Mock.on(DescribeNetworkInterfacesCommand).resolves({ NetworkInterfaces: ENIS } as any);
    ec2Mock.on(DescribeFlowLogsCommand).resolves({ FlowLogs: [] } as any);
    await securityGroupAuditHandler({}, ctx(store));
    const fixed = structuredClone(SGS);
    fixed[0]!.IpPermissions = fixed[0]!.IpPermissions.filter((p) => p.FromPort !== 22);
    ec2Mock.on(DescribeSecurityGroupsCommand).resolves({ SecurityGroups: fixed } as any);
    const env = extractEnvelope((await securityGroupAuditHandler({}, ctx(store))).content) as any;
    expect(env.memory.runs_seen).toBe(2);
    expect(env.memory.trend).toBe("improving");
    expect(env.memory.resolved_items).toContain("sg-0000000web:ingress:tcp:22-22:0.0.0.0/0");
    expect(env.memory.deltas.permissive_rules).toBe(-1);
    // no flow logs → onset falls back to memory first-seen of still-open rules
    expect(env.onset.source).toBe("memory");
    expect(env.degraded.find((d: any) => d.source === "vpc_flow_logs")?.code).toBe("not_configured");
  });

  it("degraded path: ENI lookup denied + Logs Insights failure still returns a partial verdict", async () => {
    ec2Mock.on(DescribeSecurityGroupsCommand).resolves({ SecurityGroups: SGS } as any);
    ec2Mock.on(DescribeNetworkInterfacesCommand).rejects(Object.assign(new Error("You are not authorized to perform this operation."), { name: "UnauthorizedOperation" }));
    const env = meta.outputSchema.parse(extractEnvelope((await securityGroupAuditHandler({}, ctx())).content));
    expect(env.degraded.find((d) => d.source === "ec2.DescribeNetworkInterfaces")?.code).toBe("access_denied");
    expect(env.decision.verdict).toBe("overly_permissive"); // exposure unknown → no "critical" claim
    expect(env.decision.confidence).toBeLessThanOrEqual(0.67);
    expect(env.findings.unused_groups).toEqual([]); // cannot claim unused without ENIs
    expect(env.skill.rules.some((r) => r.startsWith("ENI lookup failed"))).toBe(true);

    ec2Mock.reset();
    ec2Mock.on(DescribeSecurityGroupsCommand).resolves({ SecurityGroups: SGS } as any);
    ec2Mock.on(DescribeNetworkInterfacesCommand).resolves({ NetworkInterfaces: ENIS } as any);
    ec2Mock.on(DescribeFlowLogsCommand).resolves({ FlowLogs: [{ ResourceId: "vpc-00000001", LogDestinationType: "cloud-watch-logs", LogGroupName: "/vpc/flow", FlowLogStatus: "ACTIVE" }] } as any);
    logsMock.on(StartQueryCommand).rejects(Object.assign(new Error("User is not authorized to perform: logs:StartQuery"), { name: "AccessDeniedException" }));
    const env2 = extractEnvelope((await securityGroupAuditHandler({}, ctx())).content) as any;
    expect(env2.degraded.find((d: any) => d.source === "logs.Insights(flow_logs)")?.code).toBe("access_denied");
    expect(env2.findings.rules.find((r: any) => r.from_port === 22).traffic.observed).toBeNull();
    expect(env2.decision.verdict).toBe("critical_exposure");
  });

  it("anchor failure returns an inconclusive envelope instead of throwing", async () => {
    ec2Mock.on(DescribeSecurityGroupsCommand).rejects(Object.assign(new Error("not authorized"), { name: "UnauthorizedOperation" }));
    ec2Mock.on(DescribeNetworkInterfacesCommand).resolves({ NetworkInterfaces: [] } as any);
    const env = meta.outputSchema.parse(extractEnvelope((await securityGroupAuditHandler({}, ctx())).content));
    expect(env.decision.verdict).toBe("inconclusive");
    expect(env.decision.confidence).toBeLessThan(0.1);
    expect(env.next_actions[0]!.api_call).toBe("ec2:DescribeSecurityGroups");
  });

  it("classifiers: CIDR breadth and port sensitivity", async () => {
    const s = new Set([...ADMIN_PORTS, ...DATA_PORTS]);
    expect(classifyCidr("0.0.0.0/0")).toBe("internet");
    expect(classifyCidr("::/0")).toBe("internet");
    expect(classifyCidr("10.0.0.0/8")).toBe("wide_private");
    expect(classifyCidr("10.1.2.0/24")).toBe("narrow_private");
    expect(classifyCidr("203.0.113.7/32")).toBe("narrow_public");
    expect(classifyCidr("198.51.0.0/16")).toBe("wide_public");
    expect(classifyPorts("-1", null, null, s).cls).toBe("all_traffic");
    expect(classifyPorts("tcp", 20, 30, s).cls).toBe("admin");
    expect(classifyPorts("tcp", 3300, 3310, s).cls).toBe("data");
    expect(classifyPorts("tcp", 1024, 2047, s).cls).toBe("wide_range");
    expect(classifyPorts("tcp", 443, 443, s).cls).toBe("web");
    await expect(securityGroupAuditHandler({ group_ids: ["bad"] } as any, ctx())).rejects.toMatchObject({ code: "invalid_params" });
  });

  it("SKILL.md contains every injected rule", () => {
    const md = readFileSync(fileURLToPath(new URL("./SKILL.md", import.meta.url)), "utf8");
    for (const rule of allSkillRules(skill)) expect(md).toContain(rule);
  });
});
