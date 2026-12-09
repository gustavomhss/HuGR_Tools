// stripe_cancellation_spike_analysis — orchestration.
// sources (parallel) → onset → infra join → classify → price → verdict → fingerprint → skill.
import type { IncidentResult } from "@hugr-datadog/shared/incident";
import { iso, recallAndRemember, round, runSources, safeDiv, ToolExecutionError, withSkill, buildFingerprint, mixSignature, hourBand, inc, topN } from "@hugr-datadog/shared/incident";
import type { StripeToolContext } from "../../incident/context.js";
import { joinInfra } from "../../incident/infra.js";
import { resolveWindows } from "../../incident/inputs.js";
import { subscriptionMrr } from "../../incident/mrr.js";
import { computeOnset } from "../../incident/onset.js";
import { causeTable, churnKind, classify, dominantCurrency, indexFailures, planTable, priceImpact } from "./analyze.js";
import { sourcePlan } from "./fetchers.js";
import { meta } from "./meta.js";
import { buildConfidence, decide, decisionSentence, renderContent } from "./render.js";
import type { CancellationSpikeAnalysisParams } from "./schema.js";
import { buildSkill } from "./skill.js";
import type { CancellationSpikeResult } from "./types.js";

export async function runCancellationSpikeAnalysis(p: CancellationSpikeAnalysisParams, ctx: StripeToolContext): Promise<IncidentResult> {
  if (!ctx.clients.stripe) throw new ToolExecutionError("missing_credentials", "Stripe client not configured.", "Set STRIPE_API_KEY (restricted read key: events, subscriptions, invoices, charges).");
  const rw = resolveWindows(p, ctx.now());
  const { window: w, baseline: b, bucketSec } = rw;
  const tolSec = p.tolerance_buckets * bucketSec;

  // 1. Sources in parallel (Stripe required, the rest optional → degraded).
  const run = await runSources(sourcePlan(p, ctx, rw));
  if (run.fatal) throw new ToolExecutionError("required_source_failed", `Stripe cancellations unavailable: ${run.fatal.detail}`, "Check the Stripe key scope (events:read) and retry.");
  const v = run.values;
  const cancelEvents = v.cancellations?.data ?? [];
  const truncated = (["cancellations", "baseline", "invoice_failures", "charge_failures"] as const).filter((k) => v[k]?.truncated);

  // 2. Onset: involuntary and overall series vs trailing baseline.
  const ts = (es: typeof cancelEvents, f?: (r: string | null | undefined) => boolean) =>
    es.filter((e) => !f || f(e.data.object.cancellation_details?.reason)).map((e) => e.data.object.canceled_at ?? e.created);
  const isInv = (r: string | null | undefined) => churnKind(r) === "involuntary";
  const opts = { z: p.thresholds.onset_z, ratio: p.thresholds.spike_ratio };
  const allOnset = computeOnset(ts(cancelEvents), v.baseline ? ts(v.baseline.data) : undefined, w, b, bucketSec, opts);
  const invOnset = computeOnset(ts(cancelEvents, isInv), v.baseline ? ts(v.baseline.data, isInv) : undefined, w, b, bucketSec, opts);

  // 3. Infra join: involuntary cancellations and payment failures vs edge/app errors.
  const signals = [v.cloudflare, v.datadog];
  const join = joinInfra(invOnset.counts, signals, invOnset.starts, bucketSec, p.tolerance_buckets);
  const failuresInWindow = (v.invoice_failures?.data ?? []).filter((e) => e.created >= w.start && e.created < w.end);
  const failureOnset = computeOnset(failuresInWindow.map((e) => e.created), undefined, w, b, bucketSec, opts);
  const failureJoin = v.invoice_failures && join.available ? joinInfra(failureOnset.counts, signals, failureOnset.starts, bucketSec, p.tolerance_buckets) : null;

  // 4. Classify each cancellation (kind, decline cause, infra link, MRR, recovery prior).
  const idx = indexFailures(v.invoice_failures?.data ?? [], v.charge_failures?.data ?? []);
  const rows = classify(cancelEvents, idx, join.episodes, tolSec, p.plan_price_ids);
  const currency = dominantCurrency(rows, p.currency);
  const unpriced = cancelEvents.filter((e) => subscriptionMrr(e.data.object).unpriced_items > 0).length;
  const impact = priceImpact(rows, currency, v.invoice_failures?.data ?? [], new Set(rows.map((r) => r.subscription)), unpriced);

  const n = rows.length;
  const inv = rows.filter((r) => r.kind === "involuntary");
  const linked = inv.filter((r) => r.infra_linked);
  const counts = {
    total: n,
    involuntary: inv.length,
    voluntary: rows.filter((r) => r.kind === "voluntary").length,
    dispute: rows.filter((r) => r.kind === "dispute").length,
    unknown: rows.filter((r) => r.kind === "unknown").length,
    involuntary_share: round(safeDiv(inv.length, n), 3),
    infra_linked: linked.length,
    infra_linked_share: round(safeDiv(linked.length, inv.length), 3),
  };
  const spike = allOnset.onset !== null || invOnset.onset !== null || (allOnset.rate_ratio ?? 0) >= p.thresholds.spike_ratio;
  const chosen = invOnset.onset ? { o: invOnset.onset, series: "involuntary" as const } : allOnset.onset ? { o: allOnset.onset, series: "all" as const } : null;
  const onset = chosen
    ? { ...chosen.o, series: chosen.series, lead_lag_vs_infra_sec: join.infra_onset ? chosen.o.ts - join.infra_onset.ts : null }
    : null;
  const causes = causeTable(rows, currency);
  const verdict = decide(counts, join, spike, p.thresholds);

  // 5. Memory fingerprint (quantized so the same failure shape hashes the same).
  const declineMix: Record<string, number> = {};
  const planMix: Record<string, number> = {};
  const feedback: Record<string, number> = {};
  for (const r of inv) inc(declineMix, r.cause ?? "unknown");
  for (const r of rows) inc(planMix, r.plan);
  for (const r of rows) if (r.kind === "voluntary") inc(feedback, r.feedback ?? "none");
  const fingerprint = buildFingerprint("churn", {
    verdict,
    decline_mix: mixSignature(declineMix),
    plan_mix: mixSignature(planMix, 3, 0.2),
    paths: (join.per_source.cloudflare?.top_paths ?? []).map((x) => x.path).slice(0, 3),
    onset_band: hourBand(onset?.ts),
    involuntary_band: Math.round(counts.involuntary_share * 10) / 10,
  });

  const partial: Omit<CancellationSpikeResult, "decision" | "recurrence" | "confidence"> = {
    tool: "stripe_cancellation_spike_analysis",
    verdict,
    window: { start: iso(w.start) ?? "", end: iso(w.end) ?? "", bucket_minutes: p.bucket_minutes, baseline_start: iso(b.start) ?? "" },
    counts,
    onset,
    baseline: { ...allOnset.baseline, rate_ratio: allOnset.rate_ratio, spike },
    join: { cancellations: join, payment_failures: failureJoin },
    causes,
    voluntary_feedback: topN(feedback, 5),
    plans: planTable(rows, currency),
    impact,
    top_recoverable: [...inv]
      .filter((r) => r.currency === currency)
      .sort((a, c) => c.mrr * c.recovery_p - a.mrr * a.recovery_p)
      .slice(0, 20)
      .map((r) => ({ subscription: r.subscription, customer: r.customer, cause: r.cause, mrr: r.mrr, recovery_p: r.recovery_p, last_invoice: r.last_invoice, infra_linked: r.infra_linked })),
    fingerprint,
    degraded: run.degraded,
    data_gaps: run.gaps,
    truncated_sources: truncated,
  };
  const decision = decisionSentence(partial, p.window_hours);
  const recurrence = await recallAndRemember(ctx.memory, meta.name, fingerprint.id, decision, ctx.now());
  const confidence = buildConfidence(partial, run.gaps, v.baseline !== undefined);
  const result: CancellationSpikeResult = { ...partial, decision, recurrence, confidence };
  return withSkill({ content: renderContent(result), structured: result }, buildSkill(result, p));
}
