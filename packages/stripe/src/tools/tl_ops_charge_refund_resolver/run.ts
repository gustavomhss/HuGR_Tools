// stripe_ops_charge_refund_resolver — duplicate charges & refunds joined to edge 5xx (orphaned_charge).
import type { InfraSignal } from "@hugr-datadog/shared/incident";
import type { ListResult, StripeCharge, StripeRefund } from "../../incident/types.js";
import { appSource, edgeSource } from "@hugr-datadog/shared/incident";
import type { SourceSpec, IncidentResult } from "@hugr-datadog/shared/incident";
import { bucketStarts, bucketize, buildFingerprint, hourBand, inc, iso, mixSignature, recallAndRemember, round, runSources, safeDiv, topN, ToolExecutionError, withSkill } from "@hugr-datadog/shared/incident";
import type { StripeToolContext } from "../../incident/context.js";
import { joinInfra } from "../../incident/infra.js";
import { resolveWindows } from "../../incident/inputs.js";
import { computeOnset } from "../../incident/onset.js";
import { clusterDuplicates, paidNoOrder, payerKey, refundIssues } from "./analyze.js";
import { meta } from "./meta.js";
import { buildConfidence, decide, decisionSentence, renderContent } from "./render.js";
import type { OpsChargeRefundResolverParams } from "./schema.js";
import { buildSkill } from "./skill.js";
import type { ChargeRefundResult } from "./types.js";

export async function runOpsChargeRefundResolver(p: OpsChargeRefundResolverParams, ctx: StripeToolContext): Promise<IncidentResult> {
  const stripe = ctx.clients.stripe;
  if (!stripe) throw new ToolExecutionError("missing_credentials", "Stripe client not configured.", "Set STRIPE_API_KEY (read: charges, refunds).");
  const rw = resolveWindows(p, ctx.now());
  const { window: w, bucketSec } = rw;
  const nowSec = Math.floor(ctx.now() / 1000);
  const cust = p.customer_id ? { customer: p.customer_id } : {};
  const refundStart = Math.min(w.start, w.end - p.refund_lookback_days * 86400);

  const run = await runSources({
    charges: {
      required: true,
      impact: "no charges => nothing to resolve",
      run: () => stripe.list<StripeCharge>("/v1/charges", { "created[gte]": w.start, "created[lt]": w.end, ...cust }, p.max_pages),
    } satisfies SourceSpec<ListResult<StripeCharge>>,
    refunds: {
      required: false,
      impact: "refund states unknown: cannot tell OPEN vs REFUND_IN_PROGRESS, no stuck/failed refund diagnosis",
      run: () => stripe.list<StripeRefund>("/v1/refunds", { "created[gte]": refundStart, "created[lt]": w.end }, p.max_pages),
    } satisfies SourceSpec<ListResult<StripeRefund>>,
    cloudflare: edgeSource(ctx.clients.cloudflare, { zoneTag: p.cf_zone_tag, paths: p.cf_paths, hosts: p.cf_hosts, minErrRate: p.edge_min_error_rate, minErrors: p.edge_min_errors }, w, bucketSec, "cannot prove orphaned charges (client got 5xx after Stripe succeeded)") satisfies SourceSpec<InfraSignal>,
    datadog: appSource(ctx.clients.datadog, { metricQuery: p.dd_metric_query, logQuery: p.dd_log_query }, w, bucketSec, "no app-side timeout/error join for checkout") satisfies SourceSpec<InfraSignal>,
  });
  if (run.fatal) throw new ToolExecutionError("required_source_failed", `Stripe charges unavailable: ${run.fatal.detail}`, "Check key scope (charges:read).");
  const charges = run.values.charges?.data ?? [];
  const refunds = run.values.refunds?.data ?? [];
  const truncated = (["charges", "refunds"] as const).filter((k) => run.values[k]?.truncated);
  const tolSec = p.tolerance_buckets * bucketSec;

  // Pass 1: infra episodes (needs only infra) → Pass 2: clusters classified against episodes.
  const signals = [run.values.cloudflare, run.values.datadog];
  const starts = bucketStarts(w, bucketSec);
  const pre = joinInfra(new Array<number>(starts.length).fill(0), signals, starts, bucketSec, p.tolerance_buckets);
  const clusters = clusterDuplicates(charges, refunds, pre.episodes, tolSec, p);
  const real = clusters.filter((c) => c.pattern !== "DISTINCT_ORDERS");
  const excessTs = real.flatMap((c) => c.charges.slice(1).map((id) => charges.find((x) => x.id === id)?.created ?? 0));
  // Excess charges are sparse: detect onset on ≥15-min buckets with a Poisson-style threshold.
  const onsetRes = computeOnset(excessTs, undefined, w, rw.baseline, Math.max(bucketSec, 900), { z: 2, minCount: 2, ratio: 2 });
  const join = joinInfra(bucketize(excessTs, (t) => t, w, bucketSec), signals, starts, bucketSec, p.tolerance_buckets);
  const orphaned = real.filter((c) => c.pattern === "ORPHANED_CHARGE");
  const clustered = new Set(clusters.flatMap((c) => c.charges));
  const noOrder = paidNoOrder(charges, p.order_metadata_key, join.episodes, tolSec, clustered);
  const issues = run.values.refunds ? refundIssues(refunds, nowSec, p.refund_stuck_hours) : [];

  const curMix: Record<string, number> = {};
  for (const c of charges) inc(curMix, c.currency, c.amount);
  const currency = topN(curMix, 1)[0]?.[0] ?? "usd";
  const inCur = real.filter((c) => c.currency === currency);
  const openClusters = inCur.filter((c) => c.state === "OPEN");
  const excessOpen = openClusters.reduce((a, c) => a + c.excess_open, 0);
  const impact: ChargeRefundResult["impact"] = {
    excess_total: inCur.reduce((a, c) => a + c.excess_total, 0),
    excess_open: excessOpen,
    excess_refunding: inCur.filter((c) => c.state === "REFUND_IN_PROGRESS").reduce((a, c) => a + c.excess_open, 0),
    paid_no_order_amount: noOrder.reduce((a, x) => a + x.amount, 0),
    refund_issue_amount: issues.filter((i) => i.currency === currency).reduce((a, i) => a + i.amount, 0),
    dispute_exposure: Math.round(excessOpen * p.dispute_probability + openClusters.length * p.dispute_probability * p.dispute_fee_cents),
  };
  const counts: ChargeRefundResult["counts"] = {
    charges: charges.length,
    succeeded: charges.filter((c) => c.status === "succeeded").length,
    clusters: real.length,
    excess_charges: excessTs.length,
    customers_affected: new Set(real.map((c) => c.payer)).size,
    orphaned_clusters: orphaned.length,
    orphaned_share: round(safeDiv(orphaned.length, real.length), 3),
    paid_no_order: noOrder.length,
    identifiable_share: round(safeDiv(charges.filter((c) => c.status === "succeeded" && payerKey(c)).length, charges.filter((c) => c.status === "succeeded").length), 3),
  };
  const onset = onsetRes.onset
    ? { at: onsetRes.onset.at, z: onsetRes.onset.z, value: onsetRes.onset.value, lead_lag_vs_infra_sec: join.infra_onset ? onsetRes.onset.ts - join.infra_onset.ts : null }
    : null;
  const verdict = decide(counts, issues.length, join.available);
  const patternMix: Record<string, number> = {};
  for (const c of real) inc(patternMix, c.pattern);
  const fingerprint = buildFingerprint("dupcharge", {
    verdict,
    pattern_mix: mixSignature(patternMix),
    paths: (join.per_source.cloudflare?.top_paths ?? []).map((x) => x.path).slice(0, 3),
    statuses: (join.per_source.cloudflare?.top_statuses ?? []).map(([s]) => s).slice(0, 3),
    onset_band: hourBand(onsetRes.onset?.ts),
  });
  const focus = p.charge_id ? (clusters.find((c) => c.charges.includes(p.charge_id ?? "")) ?? null) : null;
  const partial: Omit<ChargeRefundResult, "decision" | "recurrence" | "confidence"> = {
    tool: "stripe_ops_charge_refund_resolver",
    verdict,
    currency,
    window: { start: iso(w.start) ?? "", end: iso(w.end) ?? "", bucket_minutes: p.bucket_minutes },
    counts,
    onset,
    join,
    impact,
    clusters,
    paid_no_order: noOrder,
    refund_issues: issues,
    focus,
    fingerprint,
    degraded: run.degraded,
    data_gaps: run.gaps,
    truncated_sources: truncated,
  };
  const decision = decisionSentence(partial, p.window_hours);
  const recurrence = await recallAndRemember(ctx.memory, meta.name, fingerprint.id, decision, ctx.now());
  const confidence = buildConfidence(partial, run.gaps);
  const result: ChargeRefundResult = { ...partial, decision, recurrence, confidence };
  return withSkill({ content: renderContent(result), structured: result }, buildSkill(result, p));
}
