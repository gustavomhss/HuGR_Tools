import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { EC2Provider } from "../../adapter/client.js";
import type { SecurityGroupAuditParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { DescribeSecurityGroupsCommand, type Filter, type SecurityGroup } from "@aws-sdk/client-ec2";
import type { SecurityFinding } from "./types.js";

const DANGEROUS_PORTS = new Set([22, 3389, 3306, 5432, 1433, 6379, 27017, 9200, 11211]);
const DANGEROUS_PORT_NAMES: Record<number, string> = {
  22: "SSH", 3389: "RDP", 3306: "MySQL", 5432: "PostgreSQL",
  1433: "MSSQL", 6379: "Redis", 27017: "MongoDB", 9200: "Elasticsearch", 11211: "Memcached",
};

function resolveMaxPages(env?: Record<string, unknown>): number {
  const raw = env?.["HUGR_MAX_PAGES"];
  if (typeof raw === "string") {
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 1 && n <= 200) return Math.floor(n);
  }
  return 10;
}

export const securityGroupAuditHandler = async (
  rawParams: SecurityGroupAuditParams,
  ctx: ToolContext<EC2Provider>,
): Promise<ToolResult> => {
  const params = rawParams;

  const filters: Filter[] = [];
  if (params.vpc_id) {
    filters.push({ Name: "vpc-id", Values: [params.vpc_id] });
  }

  const groups: SecurityGroup[] = [];
  let nextToken: string | undefined = params.cursor;
  const MAX_PAGES = resolveMaxPages(ctx.env);
  let truncated = false;
  for (let page = 0; page < MAX_PAGES; page++) {
    const resp = await ctx.provider.ec2.send(new DescribeSecurityGroupsCommand({
      GroupIds: params.group_ids,
      Filters: filters.length > 0 ? filters : undefined,
      MaxResults: Math.min(params.limit ?? 50, 1000),
      NextToken: nextToken,
    }));
    groups.push(...(resp.SecurityGroups ?? []));
    nextToken = resp.NextToken;
    if (!nextToken) break;
  }
  if (nextToken) truncated = true;

  if (groups.length === 0) {
    throw noDataError("security groups", params.vpc_id ? `vpc=${params.vpc_id}` : "this account/region");
  }

  const findings: SecurityFinding[] = [];
  let totalIngressRules = 0;
  let totalEgressRules = 0;
  let openToWorldCount = 0;

  for (const sg of groups) {
    const gId = sg.GroupId ?? "";
    const gName = sg.GroupName ?? "";
    const ingress = sg.IpPermissions ?? [];
    const egress = sg.IpPermissionsEgress ?? [];

    totalIngressRules += ingress.length;
    totalEgressRules += egress.length;

    for (const rule of ingress) {
      const fromPort = rule.FromPort ?? 0;
      const toPort = rule.ToPort ?? 65535;

      for (const range of rule.IpRanges ?? []) {
        if (range.CidrIp === "0.0.0.0/0") {
          openToWorldCount++;

          // Full open (all ports)
          if (fromPort === 0 && toPort === 65535) {
            findings.push({
              severity: "CRITICAL",
              groupId: gId,
              groupName: gName,
              finding: "All ports open to 0.0.0.0/0 (ingress)",
            });
          }
          // Dangerous ports
          else if (fromPort === toPort && DANGEROUS_PORTS.has(fromPort)) {
            findings.push({
              severity: "HIGH",
              groupId: gId,
              groupName: gName,
              finding: `${DANGEROUS_PORT_NAMES[fromPort] ?? `Port ${fromPort}`} (${fromPort}) open to 0.0.0.0/0`,
            });
          }
          // Port range containing dangerous ports
          else {
            for (const dp of DANGEROUS_PORTS) {
              if (dp >= fromPort && dp <= toPort) {
                findings.push({
                  severity: "HIGH",
                  groupId: gId,
                  groupName: gName,
                  finding: `Port range ${fromPort}-${toPort} includes ${DANGEROUS_PORT_NAMES[dp] ?? `port ${dp}`}, open to 0.0.0.0/0`,
                });
                break; // One finding per range
              }
            }
          }
        }
      }

      // IPv6 0.0.0.0/0 equivalent
      for (const range of rule.Ipv6Ranges ?? []) {
        if (range.CidrIpv6 === "::/0") {
          if (fromPort === toPort && DANGEROUS_PORTS.has(fromPort)) {
            findings.push({
              severity: "HIGH",
              groupId: gId,
              groupName: gName,
              finding: `${DANGEROUS_PORT_NAMES[fromPort] ?? `Port ${fromPort}`} open to ::/0 (IPv6)`,
            });
          }
        }
      }
    }

    // Check for unrestricted egress
    for (const rule of egress) {
      if (rule.IpProtocol === "-1") {
        for (const range of rule.IpRanges ?? []) {
          if (range.CidrIp === "0.0.0.0/0") {
            findings.push({
              severity: "LOW",
              groupId: gId,
              groupName: gName,
              finding: "Unrestricted egress (all traffic to 0.0.0.0/0)",
            });
          }
        }
      }
    }
  }

  findings.sort((a, b) => {
    const order: Record<string, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
    return (order[a.severity] ?? 4) - (order[b.severity] ?? 4);
  });

  const sections: string[] = [];
  sections.push("## Security Group Audit");
  sections.push(`Groups scanned: ${groups.length}`);
  sections.push(`Total ingress rules: ${totalIngressRules} | Egress rules: ${totalEgressRules}`);
  sections.push(`Rules open to 0.0.0.0/0: ${openToWorldCount}`);
  sections.push(`Findings: ${findings.length}`);
  sections.push("");

  if (findings.length > 0) {
    sections.push("## Findings");
    const headers = ["Severity", "GroupID", "GroupName", "Finding"];
    const rows = findings.map(f => ({
      Severity: f.severity,
      GroupID: sanitizeForOutput(f.groupId),
      GroupName: sanitizeForOutput(f.groupName),
      Finding: f.finding.slice(0, 80),
    }));
    sections.push(formatCSV(headers, rows));
  } else {
    sections.push("No security findings detected. All groups follow least-privilege principles.");
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, findings.length, findings.length, 0);

  const critical = findings.filter(f => f.severity === "CRITICAL").length;
  const high = findings.filter(f => f.severity === "HIGH").length;

  const baseHints: string[] = [
    "Use tl_instance_health_triage to see which instances use a specific security group",
    "Use tl_network_interface_diagnosis to see ENIs attached to risky groups",
    ...(critical > 0 ? [`CRITICAL: ${critical} security group(s) with all ports open to the internet`] : []),
    ...(high > 0 ? [`HIGH: ${high} security group(s) with dangerous ports (SSH/RDP/DB) open to the internet`] : []),
  ];
  const hints = truncated
    ? [...baseHints, `Output truncated — ${groups.length} groups processed. Pass cursor="${nextToken}" to continue from this point.`]
    : baseHints;

  const finalPagination = truncated ? { ...pagination, hasMore: true, nextCursor: nextToken } : pagination;
  return { content: trimmed, hints, pagination: finalPagination };
};
