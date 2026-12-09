// aws_ec2_security_group_audit — orchestration (fetch → join ENIs/flow logs → score → envelope).
import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import { ToolExecutionError } from "@hugr/kernel/formatter";
import type { FlowLog } from "@aws-sdk/client-ec2";
import {
  DegradedTracker, buildEnvelope, injectSkill, memoryKey, pointOnset, recallAndPersist, renderEnvelope, resolveMemoryStore,
  resolveRetryPolicy, summarizeOnset, type JoinEdge,
} from "@hugr-datadog/shared/protocol";
import type { EC2Provider } from "../../adapter/client.js";
import { SecurityGroupAuditInput, type SecurityGroupAuditParams } from "./schema.js";
import { fetchFlowLogs, fetchNetworkInterfaces, fetchSecurityGroups, fetchStaleGroups, queryFlowLogs } from "./fetchers.js";
import { ADMIN_PORTS, DATA_PORTS, accountRisk, scoreGroup } from "./score.js";
import { buildImpact, buildNextActions } from "./actions.js";
import { skill } from "./skill.js";
import { meta } from "./meta.js";
import { emptyFindings, inconclusive } from "./inconclusive.js";
import type { CrossRef, EniInfo, FlowRow, RuleFinding, SgAuditFindings, SgSummary } from "./types.js";

const hash = (s: string) => [...s].reduce((h, c) => ((h << 5) + h + c.charCodeAt(0)) >>> 0, 5381).toString(16);
const coversCwl = (f: FlowLog) => f.LogDestinationType === "cloud-watch-logs" || (!f.LogDestinationType && !!f.LogGroupName);

export const securityGroupAuditHandler = async (rawParams: SecurityGroupAuditParams, ctx: ToolContext<EC2Provider>): Promise<ToolResult> => {
  const parsed = SecurityGroupAuditInput.safeParse(rawParams ?? {});
  if (!parsed.success) throw new ToolExecutionError("invalid_params", `Invalid input: ${parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`, "group_ids must be sg-…, vpc_id must be vpc-….");
  const p = parsed.data;
  const nowMs = ctx.clock?.now() ?? Date.now();
  const retry = resolveRetryPolicy(ctx.env);
  const tracker = new DegradedTracker();
  const region = ctx.provider.region ?? "us-east-1";
  const ec2 = ctx.provider.ec2;

  // 1) anchor + ENIs + stale refs in parallel
  const [sgRes, eniRes, stale] = await Promise.all([
    tracker.attempt("ec2.DescribeSecurityGroups", () => fetchSecurityGroups(ec2, { group_ids: p.group_ids, vpc_id: p.vpc_id, cursor: p.cursor, limit: p.limit }, retry), { penalty: 0.9, impact: "no rules to audit", count: (r) => (r as { items: unknown[] }).items.length }),
    tracker.attempt("ec2.DescribeNetworkInterfaces", () => fetchNetworkInterfaces(ec2, p.vpc_id, retry), { penalty: 0.3, impact: "attachment/public exposure unknown; all groups treated as attached-private; unused groups not detected", count: (r) => (r as { items: unknown[] }).items.length }),
    p.vpc_id ? tracker.attempt("ec2.DescribeStaleSecurityGroups", () => fetchStaleGroups(ec2, p.vpc_id!, retry), { penalty: 0.02, impact: "stale references not verified", count: (s) => (s as Set<string>).size }) : Promise.resolve(undefined),
  ]);
  const store = resolveMemoryStore(ctx.env);
  if (!sgRes) return inconclusive(p, tracker, store, nowMs, region, skill);
  if (sgRes.truncated) tracker.partial("ec2.DescribeSecurityGroups", `stopped at limit=${p.limit}; continue with cursor=${sgRes.nextToken ?? "n/a"}`, "groups beyond the limit not audited", 0.1);
  if (eniRes?.truncated) tracker.partial("ec2.DescribeNetworkInterfaces", "ENI listing hit the page cap", "some attachments unknown", 0.1);

  const enis: EniInfo[] = eniRes?.items ?? [];
  const enisByGroup = new Map<string, EniInfo[]>();
  for (const e of enis) for (const g of e.groups) enisByGroup.set(g, [...(enisByGroup.get(g) ?? []), e]);
  const sensitive = new Set([...ADMIN_PORTS, ...DATA_PORTS, ...(p.extra_sensitive_ports ?? [])]);

  // 2) flow-log join for internet-exposed ENIs
  const exposedEnis = new Set<string>();
  for (const sg of sgRes.items) {
    const open = (sg.IpPermissions ?? []).some((perm) => [...(perm.IpRanges ?? []).map((r) => r.CidrIp), ...(perm.Ipv6Ranges ?? []).map((r) => r.CidrIpv6)].some((c) => c === "0.0.0.0/0" || c === "::/0" || (!!c && Number(c.split("/")[1]) < 24 && !c.includes(":"))));
    if (open) for (const e of enisByGroup.get(sg.GroupId ?? "") ?? []) if (e.public_ip) exposedEnis.add(e.id);
  }
  let flowRows: FlowRow[] | null = null;
  const covered = new Set<string>();
  let coverage: SgAuditFindings["flow_logs"]["coverage"] = "skipped";
  let logGroups: string[] = [];
  if (!p.include_flow_logs) tracker.skip("vpc_flow_logs", "not_configured", "include_flow_logs=false", "traffic evidence unknown", 0.05);
  else if (exposedEnis.size > 0) {
    const exposed = enis.filter((e) => exposedEnis.has(e.id));
    const resourceIds = [...new Set(exposed.flatMap((e) => [e.vpc_id, e.subnet_id, e.id]).filter((x): x is string => !!x))];
    const fls = await tracker.attempt("ec2.DescribeFlowLogs", () => fetchFlowLogs(ec2, resourceIds, retry), { penalty: 0.1, impact: "traffic evidence unknown" });
    const cwl = (fls ?? []).filter(coversCwl);
    for (const e of exposed) if (cwl.some((f) => f.ResourceId && [e.vpc_id, e.subnet_id, e.id].includes(f.ResourceId))) covered.add(e.id);
    logGroups = [...new Set(cwl.map((f) => f.LogGroupName).filter((x): x is string => !!x))];
    coverage = covered.size === 0 ? "none" : covered.size < exposed.length ? "partial" : "full";
    if (fls && covered.size === 0) tracker.skip("vpc_flow_logs", "not_configured", (fls ?? []).length ? "flow logs exist but deliver to S3/Firehose (Athena not queried)" : "no active flow log covers the internet-exposed ENIs", "open-but-idle vs used cannot be proven", 0.1);
    else if (covered.size > 0 && !ctx.provider.logs) tracker.skip("vpc_flow_logs", "not_configured", "no CloudWatch Logs client in provider", "traffic evidence unknown", 0.1);
    else if (covered.size > 0) {
      const pollMs = Number(ctx.env?.["HUGR_FLOWLOG_POLL_MS"] ?? 1_000);
      flowRows = (await tracker.attempt("logs.Insights(flow_logs)", () => queryFlowLogs(ctx.provider.logs!, logGroups, [...covered], { startS: Math.floor((nowMs - p.flow_log_lookback_hours * 3_600_000) / 1000), endS: Math.floor(nowMs / 1000) }, { attempts: 15, delayMs: Number.isFinite(pollMs) ? pollMs : 1_000, sleep: retry.sleep }, retry), { penalty: 0.1, impact: "traffic evidence unknown" })) ?? null;
      if (!flowRows) covered.clear();
      else if (coverage === "partial") tracker.partial("vpc_flow_logs", `${covered.size}/${exposed.length} exposed ENIs covered by CloudWatch Logs flow logs`, "uncovered ENIs scored as unknown traffic", 0.05);
    }
  }

  // 3) score
  const findings: RuleFinding[] = [];
  const refs: CrossRef[] = [];
  const groups: SgSummary[] = [];
  for (const sg of sgRes.items) {
    const r = scoreGroup(sg, { sensitive, threshold: p.permissive_threshold, includeEgress: p.include_egress, enisByGroup, flowRows, flowCoveredEnis: covered, enisKnown: !!eniRes });
    findings.push(...r.findings);
    refs.push(...r.refs.map((x) => ({ ...x, stale: stale?.has(`${x.from_group}->${x.to_group}`) ?? false })));
    groups.push(r.summary);
  }
  const ingress = findings.filter((f) => f.direction === "ingress");
  const permissive = ingress.filter((f) => f.permissive).sort((a, b) => b.risk - a.risk);
  const score = accountRisk(ingress.map((f) => f.risk));
  const residual = accountRisk(ingress.map((f) => f.residual_risk));
  const critical = permissive.filter((f) => f.severity === "critical").length;
  const unused = groups.filter((g) => g.unused);
  const badRefs = refs.filter((r) => r.cross_account || r.stale);
  const verdict = critical > 0 ? "critical_exposure" : permissive.length ? "overly_permissive" : unused.length || badRefs.length ? "hygiene_only" : "clean";

  // 4) memory + onset
  const owner = sgRes.items.find((g) => g.OwnerId)?.OwnerId;
  const scopeKey = p.vpc_id ?? (p.group_ids ? `groups-${hash([...p.group_ids].sort().join(","))}` : "all");
  const mem = await recallAndPersist(store, { tool: meta.name, key: memoryKey(meta.name, owner, region, scopeKey), nowIso: new Date(nowMs).toISOString(), metrics: { risk_score: score, residual_risk: residual, permissive_rules: permissive.length, critical_rules: critical, exposed_enis: exposedEnis.size, unused_groups: unused.length }, items: permissive.map((f) => f.key), primaryMetric: "risk_score", higherIsWorse: true }, tracker);
  const flowSignals = permissive.filter((f) => f.traffic.first_seen).map((f) => pointOnset(`public_traffic:${f.group_id}:${f.from_port ?? "all"}`, "vpc_flow_logs", Date.parse(f.traffic.first_seen!), true));
  const memSignals = permissive.map((f) => pointOnset(`rule_first_seen:${f.key}`, "memory", Date.parse(mem.firstSeen[f.key] ?? new Date(nowMs).toISOString()), true));
  const onset = summarizeOnset(flowSignals.length ? flowSignals : memSignals, flowSignals.length ? "earliest accepted public flow on a permissive rule (VPC Flow Logs, Logs Insights min(@timestamp))" : "earliest first-seen of a currently open permissive rule (tool memory; SG rules carry no creation timestamp)", nowMs);

  // 5) envelope
  const confidence = tracker.confidence(0.95);
  const fixes = permissive.filter((f) => f.exposure !== "unattached").length + (unused.length ? 1 : 0);
  const headline = `${permissive.length} rules overly permissive (${critical} critical) across ${new Set(permissive.map((f) => f.group_id)).size} SGs — risk ${score}/100, residual risk ${residual}/100 after ${fixes} fix(es), confidence ${confidence}`;
  const edges: JoinEdge[] = [
    { left: "ec2.security_groups", right: "ec2.network_interfaces", key: "GroupId ∈ ENI.Groups", matched: groups.filter((g) => g.attached_enis > 0).length, unmatched: groups.filter((g) => g.attached_enis === 0).length, status: eniRes ? "joined" : "skipped" },
    { left: "ec2.network_interfaces", right: "vpc_flow_logs", key: "interfaceId", matched: new Set((flowRows ?? []).map((r) => r.interfaceId)).size, unmatched: flowRows ? covered.size - new Set(flowRows.map((r) => r.interfaceId)).size : exposedEnis.size, status: flowRows ? "joined" : exposedEnis.size ? "skipped" : "partial" },
    { left: "ec2.security_groups", right: "ec2.security_groups", key: "UserIdGroupPairs.GroupId", matched: refs.length - badRefs.length, unmatched: badRefs.length, status: refs.length ? "joined" : "partial" },
  ];
  const tags = [...new Set(permissive.map((f) => f.port_class)), ...(permissive.some((f) => f.traffic.observed === true) ? ["traffic_observed"] : []), ...(permissive.some((f) => f.traffic.observed === false) ? ["traffic_idle"] : []), ...(tracker.has("vpc_flow_logs") || tracker.has("logs.Insights(flow_logs)") ? ["flow_logs_missing"] : []), ...(eniRes ? [] : ["eni_unknown"]), ...(badRefs.some((r) => r.cross_account) ? ["cross_account"] : [])];
  const findingsOut: SgAuditFindings = { ...emptyFindings(), rules: [...permissive, ...ingress.filter((f) => !f.permissive).sort((a, b) => b.risk - a.risk), ...findings.filter((f) => f.direction === "egress")], security_groups: groups.sort((a, b) => b.max_risk - a.max_risk), unused_groups: unused.map((g) => g.group_id), cross_references: refs, flow_logs: { coverage, log_groups: logGroups, eni_rows: flowRows?.length ?? 0 } };
  const envelope = buildEnvelope({
    tool: meta.name,
    nowMs,
    scope: { account: owner ?? null, region, vpc_id: p.vpc_id ?? null, groups_audited: groups.length, next_cursor: sgRes.nextToken ?? null },
    decision: {
      verdict, headline, score, score_semantics: "account exposure risk 0-100 (noisy-OR of ingress rule risks); lower is better", confidence,
      counts: { permissive_rules: permissive.length, critical_rules: critical, high_rules: permissive.filter((f) => f.severity === "high").length, residual_risk: residual, risk_reduction: score - residual, groups_audited: groups.length, unused_groups: unused.length, internet_exposed_enis: exposedEnis.size, cross_account_refs: refs.filter((r) => r.cross_account).length, stale_refs: refs.filter((r) => r.stale).length, rules_with_observed_traffic: permissive.filter((f) => f.traffic.observed === true).length },
      rationale: permissive.slice(0, 5).map((f) => `${f.group_id} ${f.protocol === "-1" ? "all" : `${f.from_port}-${f.to_port}`} from ${f.source}: risk ${f.risk} → ${f.residual_risk} (${f.fix})`),
    },
    onset,
    join: { keys: ["GroupId", "NetworkInterfaceId/interfaceId", "UserIdGroupPairs.GroupId"], edges, correlations: permissive.filter((f) => f.traffic.observed !== null).slice(0, 10).map((f) => ({ signals: [`sg_rule:${f.key}`, "vpc_flow_logs"], relation: f.traffic.observed ? "exercised" : "idle", detail: f.traffic.observed ? `${f.traffic.hits} accepted public flows from ${f.traffic.distinct_sources} sources` : `no accepted public flows in ${p.flow_log_lookback_hours}h` })) },
    memory: mem.block,
    impact: buildImpact(findings, groups, new Map(enis.map((e) => [e.id, e.public_ip])), new Map(enis.map((e) => [e.id, e.instance_id]))),
    next_actions: buildNextActions({ findings, groups, refs, region, vpcIds: [...new Set(enis.filter((e) => exposedEnis.has(e.id)).map((e) => e.vpc_id).filter((x): x is string => !!x))], flowCoverage: coverage }),
    skill: injectSkill(skill, verdict, tags),
    findings: findingsOut,
    tracker,
  });
  return { content: renderEnvelope(envelope), hints: [headline, ...envelope.next_actions.slice(0, 2).map((a) => `next: ${a.action}`)] };
};
