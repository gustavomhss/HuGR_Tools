// aws_cloudwatch_alarm_triage — incident protocol layer.
// Firing alarms → breach onset per alarm (start of the trailing breaching run) →
// cascade order (first mover = probable cause, later alarms = symptoms) → AWS layer →
// Cloudflare + Datadog join on the first mover's metric → memory → $ impact → verdict.

import type { ToolContext } from "@hugr/kernel/tool";
import {
  applyPenalty, crossSystemJoin, estimateImpact, formatUsd, joinPhrase, minutesBetween,
  rememberAndMatch, resolveFingerprintStore, resolveIncidentSources, shortIso, shq,
  type CorrelateConfig, type FingerprintStore, type IncidentVerdict, type SignalOutcome,
} from "@hugr-datadog/shared/incident/protocol";
import type { AlarmTriageEntry, MetricPoint } from "./types.js";

export const TOOL = "aws_cloudwatch_alarm_triage";
const MIN = 60_000;
const CASCADE_WINDOW_MIN = 15;

export type Layer = "DATABASE" | "LOAD_BALANCER" | "API_GATEWAY" | "FUNCTION" | "CONTAINER" | "COMPUTE" | "QUEUE" | "CACHE" | "EDGE" | "CUSTOM";

/** Map a CloudWatch namespace to the infrastructure layer it measures. */
export function layerOf(namespace: string): Layer {
  const n = namespace.toUpperCase();
  if (/AWS\/(RDS|DYNAMODB|DOCDB|NEPTUNE|REDSHIFT)/.test(n)) return "DATABASE";
  if (/AWS\/(APPLICATIONELB|ELB|NETWORKELB)/.test(n)) return "LOAD_BALANCER";
  if (n.startsWith("AWS/APIGATEWAY")) return "API_GATEWAY";
  if (n.startsWith("AWS/LAMBDA")) return "FUNCTION";
  if (/AWS\/(ECS|EKS)|CONTAINERINSIGHTS/.test(n)) return "CONTAINER";
  if (/AWS\/(EC2|AUTOSCALING)/.test(n)) return "COMPUTE";
  if (/AWS\/(SQS|SNS|KINESIS|KAFKA)/.test(n)) return "QUEUE";
  if (/AWS\/(ELASTICACHE|MEMORYDB)/.test(n)) return "CACHE";
  if (n.startsWith("AWS/CLOUDFRONT")) return "EDGE";
  return "CUSTOM";
}

/** Is `v` breaching `threshold` under the alarm's ComparisonOperator? */
export function breaches(v: number, threshold: number, comparison: string): boolean {
  switch (comparison) {
    case "GreaterThanOrEqualToThreshold": return v >= threshold;
    case "LessThanThreshold": return v < threshold;
    case "LessThanOrEqualToThreshold": return v <= threshold;
    default: return v > threshold;
  }
}

/** Start of the trailing contiguous breaching run, or null when the latest point is not breaching. */
export function breachOnset(series: MetricPoint[], threshold: number, comparison: string): number | null {
  let start: number | null = null;
  for (let i = series.length - 1; i >= 0; i--) {
    if (!breaches(series[i]!.v, threshold, comparison)) break;
    start = series[i]!.t;
  }
  return start;
}

/** "arn:aws:cloudwatch:us-east-1:123:alarm:x" → "us-east-1". */
export function regionOf(arn: string | null): string | null {
  return arn?.split(":")[3] || null;
}

const COUNT_METRIC = /(5xx|5XX|Error|Errors|Fault|Throttle|Throttles|Failed|Failure|DeadLetter)/;

export type AlarmCode = "CASCADE" | "CRITICAL_BREACH" | "FLAPPING" | "MINOR_BREACH";

export interface AlarmRow { e: AlarmTriageEntry; onsetMs: number | null; layer: Layer; flaps: number }

export interface AlarmVerdict {
  verdict: IncidentVerdict;
  code: AlarmCode;
  firstMover: AlarmRow;
  cascade: AlarmRow[];
  rows: AlarmRow[];
  region: string | null;
  config: CorrelateConfig | undefined;
}

/**
 * Run the protocol over the enriched firing alarms.
 * @param ctx tool context
 * @param args alarms (≥1), window, totals, correlate config
 */
export async function buildAlarmVerdict(
  ctx: ToolContext<unknown>,
  args: { entries: AlarmTriageEntry[]; since: number; until: number; totalAlarms: number; insufficient: number; config: CorrelateConfig | undefined },
): Promise<AlarmVerdict> {
  const now = ctx.clock?.now() ?? args.until;
  const rows: AlarmRow[] = args.entries.map((e) => ({
    e,
    onsetMs: breachOnset(e.series, e.threshold, e.comparison) ?? e.stateChangedMs,
    layer: layerOf(e.namespace),
    flaps: e.toAlarmTransitions.filter((t) => t >= args.since).length,
  }));
  const ordered = [...rows].sort((a, b) => (a.onsetMs ?? Infinity) - (b.onsetMs ?? Infinity));
  const firstMover = ordered[0]!;
  const cascade = ordered.filter((r) => r.onsetMs !== null && firstMover.onsetMs !== null && r.onsetMs - firstMover.onsetMs <= CASCADE_WINDOW_MIN * MIN);
  const severe = rows.filter((r) => r.e.severity === "CRITICAL" || r.e.severity === "HIGH");
  const flapper = rows.find((r) => r.flaps >= 3);
  const code: AlarmCode = cascade.length >= 2 ? "CASCADE" : severe.length > 0 ? "CRITICAL_BREACH" : flapper ? "FLAPPING" : "MINOR_BREACH";

  // Join on the first mover's metric (direction follows its comparison operator).
  const fm = firstMover.e;
  const bucketMs = Math.max(MIN, fm.periodSec * 1000);
  const onsetMs = firstMover.onsetMs ?? now;
  const splitAt = Math.max(args.since + (args.until - args.since) / 3, Math.min(onsetMs - 2 * bucketMs, args.until - 15 * MIN));
  const sources = resolveIncidentSources(ctx.user as { extras?: Record<string, unknown> } | undefined, ctx.extras);
  const join = await crossSystemJoin({
    since: args.since, until: args.until, splitAt, bucketMs, config: args.config, sources,
    primary: fm.series.length ? { name: `cw:${fm.metric}`, provider: "aws_cloudwatch", points: fm.series, direction: fm.comparison.startsWith("Less") ? "down" : "up" } : null,
  });

  // Data gaps inside CloudWatch itself are degradations too.
  const cwOutcomes: SignalOutcome[] = [];
  let cwPenalty = 0;
  for (const r of rows) {
    if (r.e.metricFetchFailed) { cwOutcomes.push({ signal: `cw_metric:${r.e.alarmName}`, provider: "aws_cloudwatch", status: "failed", reason: "GetMetricData failed — onset taken from StateUpdatedTimestamp", penalty: 0.05, fallback: `aws cloudwatch describe-alarms --alarm-names ${shq(r.e.alarmName)} and re-run` }); cwPenalty += 0.05; }
    if (r.e.historyFetchFailed) { cwOutcomes.push({ signal: `cw_history:${r.e.alarmName}`, provider: "aws_cloudwatch", status: "failed", reason: "DescribeAlarmHistory failed — flapping unknown", penalty: 0.03, fallback: `aws cloudwatch describe-alarm-history --alarm-name ${shq(r.e.alarmName)} --history-item-type StateUpdate` }); cwPenalty += 0.03; }
  }
  const penalty = Math.min(0.9, join.confidence_penalty + Math.min(0.3, cwPenalty));

  // Impact: error-count alarms with Sum statistic give request counts directly.
  const countRows = rows.filter((r) => COUNT_METRIC.test(r.e.metric) && /sum/i.test(r.e.statistic) && r.onsetMs !== null);
  const affected = countRows.length
    ? Math.max(...countRows.map((r) => r.e.series.filter((p) => p.t >= r.onsetMs!).reduce((a, p) => a + p.v, 0)))
    : join.apm ? Math.round(join.apm.incident_errors) : null;
  const perMin = countRows.length
    ? Math.max(...countRows.map((r) => (r.e.currentValue ?? 0) / Math.max(1, r.e.periodSec / 60)))
    : null;
  const durationMin = firstMover.onsetMs !== null ? Math.max(0, (now - firstMover.onsetMs) / MIN) : null;
  const impact = estimateImpact({
    affected_requests: affected, duration_minutes: durationMin, failing_requests_per_minute: perMin,
    rates: { usd_per_request: args.config?.usd_per_request, usd_per_user: args.config?.usd_per_user, usd_per_minute: args.config?.usd_per_minute },
    env: ctx.env,
    extra_assumptions: [countRows.length ? `affected_requests = Sum of ${countRows.map((r) => r.e.metric).join(", ")} since breach onset.` : join.apm ? "affected_requests = Datadog errors in window (no error-count alarm is firing)." : "No error-count alarm firing and no Datadog join → request impact unknown; only per-minute cost applies."],
  });

  const ratio = fm.currentValue !== null && fm.threshold !== 0 ? fm.currentValue / fm.threshold : null;
  const base = Math.min(0.95, 0.45
    + (firstMover.onsetMs !== null && !fm.metricFetchFailed ? 0.15 : 0)
    + (code === "CASCADE" ? 0.1 : 0)
    + (severe.length > 0 ? 0.1 : 0)
    + (join.locus !== "unknown" ? 0.1 : 0));
  const confidence = applyPenalty(base, penalty);
  const startedIso = firstMover.onsetMs !== null ? new Date(firstMover.onsetMs).toISOString() : null;
  const symptoms = cascade.filter((r) => r !== firstMover).map((r) => `${r.e.alarmName} (+${Math.round(((r.onsetMs ?? 0) - (firstMover.onsetMs ?? 0)) / MIN)} min)`);

  const decision = `${code}: ${rows.length} alarm(s) firing of ${args.totalAlarms}; first mover ${fm.alarmName} (${firstMover.layer}, ${fm.namespace} ${fm.metric} ${fm.currentValue !== null ? fm.currentValue.toFixed(2) : "n/a"} vs threshold ${fm.threshold}${ratio !== null ? `, ${ratio.toFixed(2)}×` : ""})`
    + `${startedIso ? ` breaching since ${shortIso(startedIso)} (${Math.round(durationMin ?? 0)} min)` : ""}`
    + `${symptoms.length ? `; then ${symptoms.slice(0, 3).join(", ")}` : ""}${flapper ? `; ${flapper.e.alarmName} flapped ${flapper.flaps}× in window` : ""}`
    + `; ${joinPhrase(join)}; ~${formatUsd(impact.usd_estimate)} so far${impact.usd_per_hour_if_sustained ? `, ~${formatUsd(impact.usd_per_hour_if_sustained)}/h if sustained` : ""} (${impact.severity}); confidence ${confidence.toFixed(2)}.`;
  const hypothesis = code === "CASCADE"
    ? `${firstMover.layer} (${fm.alarmName}) breached first; the ${cascade.length - 1} alarm(s) that followed within ${CASCADE_WINDOW_MIN} min are downstream symptoms — fix the first mover.`
    : code === "FLAPPING" ? `${flapper!.e.alarmName} oscillates around its threshold — likely a noisy threshold/evaluation window rather than an outage.`
    : `${firstMover.layer} pressure on ${fm.alarmName}${join.locus !== "unknown" ? `; cross-system locus ${join.locus.toUpperCase()}` : ""}.`;

  const memory = await rememberAndMatch(
    { tool: TOOL, error_class: `${fm.namespace}/${fm.metric}`, route: fm.alarmName, status_mix: {}, locus: join.locus, service: fm.dimensions.map((d) => `${d.Name}=${d.Value}`).join(",") || null, extra: { layer: firstMover.layer, cascade: String(cascade.length) } },
    `${code}: ${fm.alarmName}`,
    { store: resolveFingerprintStore(ctx.env, ctx.extras?.["fingerprintStore"] as FingerprintStore | undefined), nowIso: new Date(now).toISOString() },
  );

  return {
    code, firstMover, cascade, rows, region: regionOf(fm.alarmArn), config: args.config,
    verdict: {
      decision, hypothesis, verdict_code: `${code}/${firstMover.layer}`, confidence, confidence_base: Math.round(base * 100) / 100,
      onset: { started_at: startedIso, vs_reference_minutes: startedIso ? minutesBetween(startedIso, new Date(now).toISOString()) : null, reference: "now", first_mover: fm.alarmName },
      join: { ...join, outcomes: [...join.outcomes, ...cwOutcomes], confidence_penalty: penalty }, memory, impact,
      degraded: [...join.outcomes, ...cwOutcomes],
    },
  };
}
