// aws_ec2_instance_health_triage — orchestration only (fetchers → classify → envelope).
import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import { ToolExecutionError } from "@hugr/kernel/formatter";
import {
  DegradedTracker, buildEnvelope, injectSkill, loadPrevious, memoryKey, recallAndPersist, renderEnvelope,
  resolveMemoryStore, resolveRetryPolicy, summarizeOnset, type JoinEdge,
} from "@hugr-datadog/shared/protocol";
import type { EC2Provider } from "../../adapter/client.js";
import { InstanceHealthTriageInput, type InstanceHealthTriageParams } from "./schema.js";
import { fetchCloudWatch, fetchDatadogEvents, fetchDatadogMetrics, fetchDatadogMonitors, fetchInstance, fetchStatus } from "./fetchers.js";
import { classify } from "./classify.js";
import { buildImpact, buildNextActions } from "./actions.js";
import { skill } from "./skill.js";
import { meta } from "./meta.js";
import type { DdEvent, DdMonitor, SeriesMap, TriageFindings } from "./types.js";

type SeriesMapLike = Record<string, Array<{ t: number; v: number }> | undefined>;
const seriesCount = (m: SeriesMapLike | undefined) => Object.values(m ?? {}).filter((p) => (p?.length ?? 0) > 0).length;

export const instanceHealthTriageHandler = async (rawParams: InstanceHealthTriageParams, ctx: ToolContext<EC2Provider>): Promise<ToolResult> => {
  const parsed = InstanceHealthTriageInput.safeParse(rawParams ?? {});
  if (!parsed.success) throw new ToolExecutionError("invalid_params", `Invalid input: ${parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`, "Pass instance_id like i-0123456789abcdef0.");
  const p = parsed.data;
  const id = p.instance_id;
  const nowMs = ctx.clock?.now() ?? Date.now();
  const startMs = nowMs - p.lookback_minutes * 60_000;
  const retry = resolveRetryPolicy(ctx.env);
  const tracker = new DegradedTracker();
  const region = ctx.provider.region ?? "us-east-1";

  // 1) anchors
  const [instRes, status] = await Promise.all([
    tracker.attempt("ec2.DescribeInstances", () => fetchInstance(ctx.provider.ec2, id, retry), { penalty: 0.25, impact: "no state/type/ASG/volumes; burstable detection assumed", count: (r) => ((r as { instance?: unknown }).instance ? 1 : 0) }),
    tracker.attempt("ec2.DescribeInstanceStatus", () => fetchStatus(ctx.provider.ec2, id, retry), { penalty: 0.3, impact: "no AWS status checks or scheduled events", count: (s) => (s ? 1 : 0) }),
  ]);
  if (tracker.entries.some((e) => e.source === "ec2.DescribeInstances" && e.code === "not_found") || (instRes && !instRes.instance)) {
    throw new ToolExecutionError("no_data", `Instance ${id} not found in ${region}.`, "Check the instance id and the AWS-REGION header.");
  }
  const inst = instRes?.instance;
  const type = inst?.InstanceType ?? null;
  const burstable = type ? /^t[234]/.test(type) : true;
  const asg = inst?.Tags?.find((t) => t.Key === "aws:autoscaling:groupName")?.Value ?? null;

  // 2) memory preload (baseline feeds the classifier)
  const store = resolveMemoryStore(ctx.env);
  const key = memoryKey(meta.name, instRes?.ownerId, region, id);
  const prev = await loadPrevious(store, key, tracker);

  // 3) CloudWatch + Datadog in parallel
  const scope = p.datadog_scope ?? `instance-id:${id}`;
  const cwP: Promise<SeriesMap | undefined> = ctx.provider.cloudwatch
    ? tracker.attempt("cloudwatch.GetMetricData", () => fetchCloudWatch(ctx.provider.cloudwatch!, id, { startMs, endMs: nowMs, periodS: p.period_seconds, burstable }, retry), { penalty: 0.3, impact: "no CPU/credit/network/EBS time series → onset from AWS status only", count: (m) => seriesCount(m as SeriesMap) })
    : Promise.resolve(tracker.skip("cloudwatch", "not_configured", "no CloudWatch client in provider", "no metric time series", 0.3)).then(() => undefined);
  let ddP: Promise<[{ series: SeriesMap; failed: number } | undefined, DdMonitor[] | undefined, DdEvent[] | undefined]>;
  const dd = ctx.provider.datadog;
  if (!p.include_datadog) {
    tracker.skip("datadog", "not_configured", "include_datadog=false", "no guest-side memory/disk/agent signals", 0.05);
    ddP = Promise.resolve([undefined, undefined, undefined]);
  } else if (!dd) {
    const why = ctx.provider.datadogStatus === "invalid" ? "DD-API-KEY / DD-APPLICATION-KEY headers malformed" : "no DD-API-KEY / DD-APPLICATION-KEY headers";
    tracker.skip("datadog", "not_configured", why, "no guest-side memory/disk/agent signals; CloudWatch-only verdict", 0.1);
    ddP = Promise.resolve([undefined, undefined, undefined]);
  } else {
    const fromS = Math.floor(startMs / 1000);
    const toS = Math.floor(nowMs / 1000);
    ddP = Promise.all([
      tracker.attempt("datadog.metrics", () => fetchDatadogMetrics(dd, scope, fromS, toS), { penalty: 0.1, impact: "no guest-side memory/disk/steal/agent signals", count: (r) => seriesCount((r as { series: SeriesMap }).series) }),
      tracker.attempt("datadog.monitors", () => fetchDatadogMonitors(dd, scope), { penalty: 0.03, impact: "alerting monitors unknown" }),
      tracker.attempt("datadog.events", () => fetchDatadogEvents(dd, scope, fromS, toS), { penalty: 0.02, impact: "event timeline unknown" }),
    ]);
  }
  const [cw, [ddm, monitors, events]] = await Promise.all([cwP, ddP]);
  if (cw && seriesCount(cw) === 0) tracker.partial("cloudwatch.GetMetricData", "no datapoints returned for the window (new/stopped instance or metrics not yet published)", "verdict relies on status checks only", 0.2);
  if (ddm && ddm.failed > 0) tracker.partial("datadog.metrics", `${ddm.failed} of 6 Datadog metric queries failed`, "some guest signals missing", 0.03);

  // 4) classify
  const c = classify({ instance: inst, status, cw, dd: ddm?.series, monitors, events, burstable, baseline: prev.record?.baseline ?? null }, p.thresholds, nowMs);
  const rootSignals = c.signals.filter((s) => s.cause === c.rootCause);
  const onset = summarizeOnset(rootSignals.length ? rootSignals : c.verdict === "healthy" ? [] : c.signals, `earliest breach of root-cause signals: AWS ImpairedSince, or ≥${p.thresholds.min_consecutive} consecutive ${p.period_seconds}s periods over threshold (CloudWatch/Datadog)`, nowMs);

  // 5) join edges
  const ddSeries = seriesCount(ddm?.series);
  const edges: JoinEdge[] = [
    { left: "ec2.instance", right: "ec2.status", key: "InstanceId", matched: status ? 1 : 0, unmatched: status ? 0 : 1, status: status ? "joined" : status === null ? "partial" : "skipped" },
    { left: "ec2.instance", right: "cloudwatch.AWS/EC2", key: "Dimension InstanceId", matched: seriesCount(cw), unmatched: cw ? Math.max(0, (burstable ? 11 : 9) - seriesCount(cw)) : 0, status: cw ? (seriesCount(cw) > 0 ? "joined" : "partial") : "skipped" },
    { left: "ec2.instance", right: "datadog.metrics", key: scope, matched: ddSeries, unmatched: ddm ? 6 - ddSeries : 0, status: ddm ? (ddSeries > 0 ? "joined" : "partial") : "skipped" },
    { left: "ec2.instance", right: "datadog.monitors", key: scope, matched: monitors?.length ?? 0, unmatched: 0, status: monitors ? "joined" : "skipped" },
  ];

  // 6) memory
  const metrics: Record<string, number> = { health_score: c.healthScore };
  for (const [k, v] of Object.entries(c.metrics)) if (v !== null) metrics[k] = v;
  const items = c.causes.filter((x) => x.score >= 0.3).map((x) => `cause:${x.cause}`);
  const mem = await recallAndPersist(store, { tool: meta.name, key, nowIso: new Date(nowMs).toISOString(), metrics, items, primaryMetric: "health_score", higherIsWorse: false, baselineMetrics: ["cpu_avg", "net_in_avg"] }, tracker, prev);

  // 7) decision
  const top = c.causes[0];
  const confidence = tracker.confidence(c.baseConfidence);
  const statusFailed = [status?.SystemStatus?.Status, status?.InstanceStatus?.Status, status?.AttachedEbsStatus?.Status].filter((s) => s === "impaired").length;
  const pendingEvents = (status?.Events ?? []).filter((e) => !/^\[(Completed|Canceled)\]/i.test(e.Description ?? ""));
  const headline =
    c.verdict === "healthy"
      ? `HEALTHY — health ${c.healthScore}/100, 0 root-cause signals, confidence ${confidence}`
      : `${c.verdict.toUpperCase()} — root cause ${c.rootCause}${top ? ` (${top.score})` : ""}, health ${c.healthScore}/100${onset.detected ? `, onset ${onset.first_breach_at}` : ""}, confidence ${confidence}`;
  const findings: TriageFindings = {
    instance: { id, type, state: inst?.State?.Name ?? null, state_reason: inst?.StateReason?.Message ?? null, az: inst?.Placement?.AvailabilityZone ?? null, launch_time: inst?.LaunchTime ? new Date(inst.LaunchTime).toISOString() : null, burstable },
    root_cause: c.rootCause,
    causes: c.causes,
    status_checks: {
      system: status?.SystemStatus?.Status ?? "unknown",
      instance: status?.InstanceStatus?.Status ?? "unknown",
      ebs: status?.AttachedEbsStatus?.Status ?? "unknown",
      details: [...(status?.SystemStatus?.Details ?? []), ...(status?.InstanceStatus?.Details ?? [])].filter((d) => d.Status !== "passed").map((d) => `${d.Name}=${d.Status}`),
    },
    scheduled_events: pendingEvents.map((e) => ({ code: String(e.Code ?? ""), not_before: e.NotBefore ? new Date(e.NotBefore).toISOString() : null, description: String(e.Description ?? "") })),
    metrics: c.metrics,
    datadog: { monitors_alerting: (monitors ?? []).map((m) => `${m.name} (${m.overall_state})`), events_in_window: events?.length ?? 0, agent_reporting: c.agentReporting },
  };
  const envelope = buildEnvelope({
    tool: meta.name,
    nowMs,
    scope: { account: instRes?.ownerId ?? null, region, instance_id: id, window_minutes: p.lookback_minutes, period_seconds: p.period_seconds },
    decision: {
      verdict: c.verdict,
      headline,
      score: c.healthScore,
      score_semantics: "health 0-100 (100 = healthy); 100 × Π(1 − cause_score × severity × 0.9)",
      confidence,
      counts: {
        causes_flagged: c.causes.filter((x) => x.score >= 0.3).length,
        signals_breached: c.signals.length,
        status_checks_failed: statusFailed,
        scheduled_events: pendingEvents.length,
        datadog_monitors_alerting: monitors?.length ?? 0,
        sources_ok: tracker.okCount(),
        sources_degraded: tracker.entries.length,
      },
      rationale: c.rationale,
    },
    onset,
    join: { keys: ["InstanceId", scope], edges, correlations: c.correlations },
    memory: mem.block,
    impact: buildImpact(c, id, inst, status, asg, onset, monitors?.length ?? 0, p.downtime_cost_per_hour_usd),
    next_actions: buildNextActions(c, id, region, inst, asg),
    skill: injectSkill(skill, c.verdict, [c.rootCause, ...c.causes.filter((x) => x.score >= 0.5).map((x) => x.cause), ...(tracker.has("datadog") || tracker.has("datadog.metrics") ? ["datadog"] : [])]),
    findings,
    tracker,
  });
  return { content: renderEnvelope(envelope), hints: [headline, ...envelope.next_actions.slice(0, 2).map((a) => `next: ${a.action} → ${a.command}`)] };
};
