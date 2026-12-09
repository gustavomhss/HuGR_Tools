// Provider calls for aws_ec2_security_group_audit. Read-only:
// ec2:DescribeSecurityGroups, ec2:DescribeNetworkInterfaces, ec2:DescribeFlowLogs,
// ec2:DescribeStaleSecurityGroups, logs:StartQuery + logs:GetQueryResults (Insights read).
import {
  DescribeFlowLogsCommand, DescribeNetworkInterfacesCommand, DescribeSecurityGroupsCommand, DescribeStaleSecurityGroupsCommand,
  type EC2Client, type FlowLog, type SecurityGroup,
} from "@aws-sdk/client-ec2";
import { GetQueryResultsCommand, StartQueryCommand, type CloudWatchLogsClient } from "@aws-sdk/client-cloudwatch-logs";
import { paginate, withAwsRetry, type PageResult, type RetryPolicy } from "@hugr-datadog/shared/protocol";
import type { EniInfo, FlowRow } from "./types.js";

export async function fetchSecurityGroups(ec2: EC2Client, q: { group_ids?: string[]; vpc_id?: string; cursor?: string; limit: number }, retry: RetryPolicy): Promise<PageResult<SecurityGroup> & { nextToken?: string }> {
  let first = true;
  let lastToken: string | undefined;
  const page = await paginate(
    (token) => {
      const t = first ? q.cursor : token;
      first = false;
      return withAwsRetry(() => ec2.send(new DescribeSecurityGroupsCommand({
        GroupIds: q.group_ids,
        Filters: q.vpc_id ? [{ Name: "vpc-id", Values: [q.vpc_id] }] : undefined,
        MaxResults: q.group_ids ? undefined : Math.min(1_000, Math.max(5, q.limit)),
        NextToken: t,
      })), retry);
    },
    (p) => p.SecurityGroups ?? [],
    (p) => (lastToken = p.NextToken),
    q.group_ids ? 10 : Math.ceil(q.limit / Math.min(1_000, Math.max(5, q.limit))),
  );
  const truncated = page.truncated || page.items.length > q.limit;
  return { items: page.items.slice(0, q.limit), pages: page.pages, truncated, nextToken: truncated ? lastToken : undefined };
}

export async function fetchNetworkInterfaces(ec2: EC2Client, vpcId: string | undefined, retry: RetryPolicy, maxPages = 20): Promise<PageResult<EniInfo>> {
  const page = await paginate(
    (token) => withAwsRetry(() => ec2.send(new DescribeNetworkInterfacesCommand({ Filters: vpcId ? [{ Name: "vpc-id", Values: [vpcId] }] : undefined, MaxResults: 1_000, NextToken: token })), retry),
    (p) => p.NetworkInterfaces ?? [],
    (p) => p.NextToken,
    maxPages,
  );
  return {
    ...page,
    items: page.items.map((n) => ({
      id: n.NetworkInterfaceId ?? "",
      groups: (n.Groups ?? []).map((g) => g.GroupId ?? "").filter(Boolean),
      public_ip: n.Association?.PublicIp ?? ((n.Ipv6Addresses ?? []).length ? (n.Ipv6Addresses![0]!.Ipv6Address ?? null) : null),
      instance_id: n.Attachment?.InstanceId ?? null,
      subnet_id: n.SubnetId ?? null,
      vpc_id: n.VpcId ?? null,
      type: String(n.InterfaceType ?? "interface"),
    })),
  };
}

export async function fetchFlowLogs(ec2: EC2Client, resourceIds: string[], retry: RetryPolicy): Promise<FlowLog[]> {
  if (resourceIds.length === 0) return [];
  const res = await withAwsRetry(() => ec2.send(new DescribeFlowLogsCommand({ Filter: [{ Name: "resource-id", Values: resourceIds.slice(0, 200) }] })), retry);
  return (res.FlowLogs ?? []).filter((f) => f.FlowLogStatus === "ACTIVE" || f.FlowLogStatus === undefined);
}

export async function fetchStaleGroups(ec2: EC2Client, vpcId: string, retry: RetryPolicy): Promise<Set<string>> {
  const page = await paginate(
    (token) => withAwsRetry(() => ec2.send(new DescribeStaleSecurityGroupsCommand({ VpcId: vpcId, NextToken: token })), retry),
    (p) => p.StaleSecurityGroupSet ?? [],
    (p) => p.NextToken,
    10,
  );
  const stale = new Set<string>();
  for (const g of page.items) {
    for (const perm of [...(g.StaleIpPermissions ?? []), ...(g.StaleIpPermissionsEgress ?? [])]) {
      for (const pair of perm.UserIdGroupPairs ?? []) if (pair.GroupId) stale.add(`${g.GroupId}->${pair.GroupId}`);
    }
  }
  return stale;
}

/** Private source ranges excluded so hits mean *public* traffic. */
const PRIVATE_FILTER = ['"10.0.0.0/8"', '"172.16.0.0/12"', '"192.168.0.0/16"', '"100.64.0.0/10"'].map((c) => `not isIpv4InSubnet(srcAddr, ${c})`).join(" and ");

export function flowLogQuery(eniIds: string[]): string {
  const list = eniIds.map((e) => `"${e.replace(/[^a-z0-9-]/g, "")}"`).join(", ");
  return [
    "fields @timestamp, interfaceId, dstPort, srcAddr, action",
    `| filter action = "ACCEPT" and interfaceId in [${list}] and ${PRIVATE_FILTER}`,
    "| stats count(*) as hits, count_distinct(srcAddr) as srcs, min(@timestamp) as first_seen by interfaceId, dstPort",
    "| sort hits desc",
    "| limit 5000",
  ].join("\n");
}

/** Logs Insights over the flow-log group(s); polls until Complete. Throws on Failed/Timeout so the tracker can degrade. */
export async function queryFlowLogs(
  logs: CloudWatchLogsClient,
  logGroups: string[],
  eniIds: string[],
  window: { startS: number; endS: number },
  poll: { attempts: number; delayMs: number; sleep: (ms: number) => Promise<void> },
  retry: RetryPolicy,
): Promise<FlowRow[]> {
  const started = await withAwsRetry(() => logs.send(new StartQueryCommand({ logGroupNames: logGroups.slice(0, 50), startTime: window.startS, endTime: window.endS, queryString: flowLogQuery(eniIds.slice(0, 200)), limit: 5_000 })), retry);
  const queryId = started.queryId;
  if (!queryId) throw new Error("StartQuery returned no queryId");
  for (let i = 0; i < poll.attempts; i++) {
    const res = await withAwsRetry(() => logs.send(new GetQueryResultsCommand({ queryId })), retry);
    if (res.status === "Complete") {
      return (res.results ?? []).map((row) => {
        const f = Object.fromEntries(row.map((c) => [c.field ?? "", c.value ?? ""]));
        return { interfaceId: f["interfaceId"] ?? "", dstPort: Number(f["dstPort"]), hits: Number(f["hits"] ?? 0), srcs: Number(f["srcs"] ?? 0), first_seen: f["first_seen"] ? new Date(String(f["first_seen"]).replace(" ", "T") + (String(f["first_seen"]).endsWith("Z") ? "" : "Z")).toISOString() : null };
      });
    }
    if (res.status === "Failed" || res.status === "Cancelled" || res.status === "Timeout") throw new Error(`Logs Insights query ${res.status}`);
    await poll.sleep(poll.delayMs);
  }
  throw new Error(`Logs Insights query timeout after ${poll.attempts} polls`);
}
