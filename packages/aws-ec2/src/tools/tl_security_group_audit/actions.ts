// next_actions + impact for aws_ec2_security_group_audit (recommendations only — never executed).
import type { Impact, NextAction } from "@hugr-datadog/shared/protocol";
import { accountRisk } from "./score.js";
import type { CrossRef, RuleFinding, SgSummary } from "./types.js";

function permissionJson(f: RuleFinding, sourceOverride?: string): string {
  const src = sourceOverride ?? f.source;
  const perm: Record<string, unknown> = { IpProtocol: f.protocol };
  if (f.protocol !== "-1" && f.from_port !== null) {
    perm["FromPort"] = f.from_port;
    perm["ToPort"] = f.to_port;
  }
  if (f.source_class === "sg_ref" || f.source_class === "cross_account_sg") {
    const [maybeUser, gid] = src.includes("/") ? src.split("/") : [undefined, src];
    perm["UserIdGroupPairs"] = [{ GroupId: gid, ...(maybeUser ? { UserId: maybeUser } : {}) }];
  } else if (f.source_class === "prefix_list") perm["PrefixListIds"] = [{ PrefixListId: src }];
  else if (src.includes(":")) perm["Ipv6Ranges"] = [{ CidrIpv6: src }];
  else perm["IpRanges"] = [{ CidrIp: src }];
  return `'${JSON.stringify([perm])}'`;
}

const portLabel = (f: RuleFinding) => (f.protocol === "-1" ? "all traffic" : f.from_port === f.to_port ? `${f.protocol}/${f.from_port}` : `${f.protocol}/${f.from_port}-${f.to_port}`);

export function buildNextActions(args: {
  findings: RuleFinding[];
  groups: SgSummary[];
  refs: CrossRef[];
  region: string;
  vpcIds: string[];
  flowCoverage: string;
}): NextAction[] {
  const r = `--region ${args.region}`;
  const ingress = args.findings.filter((f) => f.direction === "ingress");
  const permissive = ingress.filter((f) => f.permissive).sort((a, b) => b.risk - a.risk);
  const acts: NextAction[] = [];
  const fixed = new Set<string>();
  for (const f of permissive.filter((x) => x.exposure !== "unattached").slice(0, 6)) {
    fixed.add(f.key);
    const after = accountRisk(ingress.map((x) => (fixed.has(x.key) ? x.residual_risk : x.risk)));
    const narrowSrc = f.port_class === "all_traffic" || f.port_class === "all_ports" ? undefined : f.source.includes(":") ? "<admin-cidr>/128" : "<admin-cidr>/32";
    const revoke = `aws ec2 revoke-security-group-ingress --group-id ${f.group_id} --ip-permissions ${permissionJson(f)} ${r}`;
    const authorize = narrowSrc && f.port_class !== "admin" ? ` && aws ec2 authorize-security-group-ingress --group-id ${f.group_id} --ip-permissions ${permissionJson(f, narrowSrc)} ${r}` : "";
    const trafficNote = f.traffic.observed === true ? ` — ${f.traffic.hits} public flows from ${f.traffic.distinct_sources} sources observed, coordinate before closing` : f.traffic.observed === false ? " — no public traffic observed in flow logs, safe to close" : "";
    acts.push({
      rank: 0,
      priority: f.severity === "low" ? "medium" : f.severity,
      action: `${f.group_id} (${f.group_name}): ${portLabel(f)} from ${f.source} → ${f.fix}`,
      why: `risk ${f.risk} (${f.source_class} × ${f.port_class} × ${f.exposure}${f.sensitive_ports.length ? `, sensitive ports ${f.sensitive_ports.slice(0, 5).join(",")}` : ""})${trafficNote}`,
      command: revoke + authorize,
      api_call: authorize ? "ec2:RevokeSecurityGroupIngress + ec2:AuthorizeSecurityGroupIngress" : "ec2:RevokeSecurityGroupIngress",
      mutating: true,
      expected_score_after: after,
    });
  }
  const unused = args.groups.filter((g) => g.unused);
  if (unused.length) {
    const unusedRisky = new Set(permissive.filter((f) => f.exposure === "unattached").map((f) => f.key));
    for (const k of unusedRisky) fixed.add(k);
    acts.push({
      rank: 0,
      priority: unusedRisky.size ? "medium" : "low",
      action: `Delete ${unused.length} unused security group(s) (not attached to any ENI)`,
      why: `${unusedRisky.size} latent permissive rule(s) live in unused groups; unused groups get attached by mistake later`,
      command: `for g in ${unused.slice(0, 20).map((g) => g.group_id).join(" ")}; do aws ec2 delete-security-group --group-id $g ${r}; done`,
      api_call: "ec2:DeleteSecurityGroup",
      mutating: true,
      expected_score_after: accountRisk(ingress.map((x) => (fixed.has(x.key) ? x.residual_risk : x.risk))),
    });
  }
  const badRefs = args.refs.filter((x) => x.stale || x.cross_account);
  if (badRefs.length) {
    acts.push({ rank: 0, priority: "medium", action: `Review ${badRefs.length} cross-account / stale security-group reference(s)`, why: "references to groups in other accounts or deleted peers widen trust silently", command: args.vpcIds[0] ? `aws ec2 describe-stale-security-groups --vpc-id ${args.vpcIds[0]} ${r}` : `aws ec2 describe-security-group-rules --filters Name=group-id,Values=${badRefs[0]!.from_group} ${r}`, api_call: "ec2:DescribeStaleSecurityGroups", mutating: false });
  }
  if (args.flowCoverage === "none" && args.vpcIds.length) {
    acts.push({ rank: 0, priority: "low", action: "Enable VPC Flow Logs to CloudWatch Logs so the next audit can prove which open ports carry traffic", why: "without flow logs every open port is scored as 'unknown traffic' (lower confidence)", command: `aws ec2 create-flow-logs --resource-type VPC --resource-ids ${args.vpcIds.slice(0, 5).join(" ")} --traffic-type ALL --log-destination-type cloud-watch-logs --log-group-name /hugr/vpc-flow-logs --deliver-logs-permission-arn <flow-logs-role-arn> ${r}`, api_call: "ec2:CreateFlowLogs", mutating: true });
  }
  if (acts.length === 0) acts.push({ rank: 0, priority: "info", action: "No overly permissive rules — keep this run as the baseline", why: "memory will flag any rule added before the next run", command: `aws ec2 describe-security-groups ${r}`, api_call: "ec2:DescribeSecurityGroups", mutating: false });
  return acts.map((a, i) => ({ ...a, rank: i + 1 }));
}

export function buildImpact(findings: RuleFinding[], groups: SgSummary[], enisPublicById: Map<string, string | null>, instancesByEni: Map<string, string | null>): Impact {
  const bad = findings.filter((f) => f.permissive);
  const exposedEnis = new Set(bad.filter((f) => f.exposure === "public_attached").flatMap((f) => f.public_enis));
  const instances = new Set([...exposedEnis].map((e) => instancesByEni.get(e)).filter((x): x is string => !!x));
  const publicIps = new Set([...exposedEnis].map((e) => enisPublicById.get(e)).filter((x): x is string => !!x));
  const sensitiveInternet = new Set(bad.filter((f) => f.source_class === "internet" && f.exposure === "public_attached").flatMap((f) => (f.port_class === "all_traffic" || f.port_class === "all_ports" ? ["all"] : f.sensitive_ports.map(String))));
  const sgs = new Set(bad.map((f) => f.group_id));
  return {
    summary: bad.length
      ? `${bad.length} permissive rule(s) in ${sgs.size} SG(s); ${exposedEnis.size} internet-reachable ENI(s) on ${instances.size} instance(s) / ${publicIps.size} public IP(s)`
      : "no overly permissive rules",
    affected_count: sgs.size + exposedEnis.size,
    affected_resources: [...sgs, ...exposedEnis, ...instances].slice(0, 100),
    blast_radius: {
      sgs_with_permissive_rules: sgs.size,
      internet_exposed_enis: exposedEnis.size,
      internet_exposed_instances: instances.size,
      public_ips: publicIps.size,
      sensitive_ports_open_to_internet: [...sensitiveInternet].join(",") || "none",
      rules_with_observed_public_traffic: bad.filter((f) => f.traffic.observed === true).length,
      unused_groups: groups.filter((g) => g.unused).length,
    },
    estimated_cost_usd: null,
    cost_model: null,
  };
}
