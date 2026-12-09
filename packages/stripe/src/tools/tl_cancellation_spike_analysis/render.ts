// Verdict, decision sentence, confidence and markdown rendering.
import type { Confidence, DataGap } from "@hugr-datadog/shared/incident";
import { duration, hhmm, mdTable, money, pct, range, sampleScore, scoreConfidence } from "@hugr-datadog/shared/incident";
import type { InfraJoin } from "../../incident/infra.js";
import { infraLabel, mainEpisode } from "../../incident/infra.js";
import type { CancellationSpikeAnalysisParams } from "./schema.js";
import type { CancellationSpikeResult, Verdict } from "./types.js";

type Partial = Omit<CancellationSpikeResult, "decision" | "recurrence" | "confidence">;

export function decide(
  c: CancellationSpikeResult["counts"],
  join: InfraJoin,
  spike: boolean,
  t: CancellationSpikeAnalysisParams["thresholds"],
): Verdict {
  if (!spike || c.total === 0) return "NO_SPIKE";
  if (c.involuntary_share >= t.involuntary_share) {
    const lift = join.combined?.lift ?? 0;
    return join.available && c.infra_linked_share >= t.edge_overlap && lift >= t.min_lift
      ? "INFRA_DRIVEN_INVOLUNTARY_CHURN"
      : "PAYMENT_DRIVEN_INVOLUNTARY_CHURN";
  }
  if (c.voluntary / Math.max(1, c.total) >= 0.5) return "VOLUNTARY_CHURN_SPIKE";
  return "MIXED_CHURN_SPIKE";
}

export function decisionSentence(r: Partial, hours: number): string {
  const cur = r.impact.currency;
  const c = r.counts;
  const ratio = r.baseline.rate_ratio !== null ? `${r.baseline.rate_ratio}× baseline` : "no trailing baseline";
  const onset = r.onset ? `, onset ${hhmm(r.onset.ts)}` : "";
  const head =
    r.verdict === "NO_SPIKE"
      ? `No cancellation spike: ${c.total} cancellations in the last ${hours}h (${ratio}); ${pct(c.involuntary_share)} involuntary`
      : `${pct(c.involuntary_share)} of the ${c.total} cancellations in the last ${hours}h were involuntary (${ratio}${onset})`;
  const j = r.join.cancellations;
  let infra: string;
  if (!j.available) infra = `edge/app join unavailable (${r.data_gaps.filter((g) => g.source === "cloudflare" || g.source === "datadog").map((g) => `${g.source} ${g.reason}`).join(", ") || "no signal"})`;
  else if (c.involuntary === 0) infra = `${j.episodes.length} infra error episode(s) seen but no involuntary churn to attribute`;
  else {
    const ep = mainEpisode(j.episodes);
    const lag = r.onset?.lead_lag_vs_infra_sec;
    const lagTxt = lag === null || lag === undefined ? "" : Math.abs(lag) < 60 ? "; churn onset in the same bucket as infra onset" : lag > 0 ? `; churn trailed infra by ${duration(lag)}` : `; churn LED infra by ${duration(lag)} — infra unlikely root cause`;
    infra = ep
      ? `${pct(c.infra_linked_share)} of those coincided with the ${range(ep[0], ep[1])} ${infraLabel(j)} (lift ${j.combined?.lift ?? 0}${lagTxt})`
      : `none coincided with an edge/app error burst (${j.sources.join("+")} clean)`;
  }
  const i = r.impact;
  const money1 = `${money(i.mrr_lost, cur)} MRR lost (${money(i.involuntary_mrr, cur)} involuntary, ${money(i.voluntary_mrr, cur)} voluntary), ~${money(i.recoverable_mrr, cur)} recoverable via retry/reactivation`;
  const atRisk = i.at_risk_invoices > 0 ? `, ${money(i.at_risk_mrr, cur)} more at risk in ${i.at_risk_invoices} open dunning invoices` : "";
  return `${head}; ${infra}; ${money1}${atRisk}.`;
}

export function buildConfidence(r: Partial, gaps: DataGap[], hasBaseline: boolean): Confidence {
  const c = r.counts;
  const inv = r.causes.reduce((a, x) => a + x.count, 0);
  const coded = r.causes.filter((x) => x.cause !== "unknown" && x.cause !== "infra_blocked").reduce((a, x) => a + x.count, 0) + (r.causes.find((x) => x.cause === "infra_blocked")?.count ?? 0);
  const strength = r.join.cancellations.combined?.strength ?? 0;
  const infraVerdict = r.verdict === "INFRA_DRIVEN_INVOLUNTARY_CHURN";
  return scoreConfidence(
    [
      { name: "sample_size", weight: 0.2, score: sampleScore(c.total, 20), reason: `${c.total} cancellations (n/(n+20))` },
      {
        name: "baseline_quality",
        weight: 0.2,
        score: hasBaseline ? (r.truncated_sources.includes("baseline") ? 0.6 : 1) : 0.4,
        reason: hasBaseline ? `trailing baseline, ${r.baseline.buckets} buckets` : "fell back to in-window robust baseline",
      },
      { name: "reason_coverage", weight: 0.15, score: 1 - c.unknown / Math.max(1, c.total), reason: `${c.unknown} cancellations without cancellation_details.reason` },
      { name: "decline_coverage", weight: 0.15, score: inv === 0 ? 1 : coded / inv, reason: `${coded}/${inv} involuntary with a decline code or infra link` },
      {
        name: "join_decisiveness",
        weight: 0.2,
        score: !r.join.cancellations.available ? 0 : infraVerdict ? strength : 1 - strength,
        reason: !r.join.cancellations.available ? "no infra signal to confirm/refute" : `join strength ${strength} (${infraVerdict ? "supports" : "argues against"} infra cause)`,
      },
      { name: "completeness", weight: 0.1, score: r.truncated_sources.length ? 0.5 : 1, reason: r.truncated_sources.length ? `truncated: ${r.truncated_sources.join(", ")}` : "all pages read" },
    ],
    gaps,
  );
}

export function renderContent(r: CancellationSpikeResult): string {
  const cur = r.impact.currency;
  const j = r.join.cancellations;
  const lines = [
    `## ${r.verdict} — confidence ${r.confidence.score} (${r.confidence.level})`,
    `**${r.decision}**`,
    "",
    `**Onset:** ${r.onset ? `${r.onset.at} (${r.onset.series}, z=${r.onset.z}, ${r.onset.ratio}× baseline bucket; peak ${r.onset.peak_value} at ${r.onset.peak_at}); infra onset ${j.infra_onset?.at ?? "n/a"}; lead/lag ${r.onset.lead_lag_vs_infra_sec ?? "n/a"}s` : "no bucket exceeded baseline"}`,
    `**Join:** ${j.available ? `overlap ${pct(j.combined?.overlap_share ?? 0)}, lift ${j.combined?.lift}, r=${j.combined?.pearson_r}, best lag ${j.combined?.best_lag_buckets} buckets (r=${j.combined?.best_lag_r}), strength ${j.combined?.strength}` : "unavailable"}`,
    `**Memory:** ${r.fingerprint.id}${r.recurrence.seen_before ? ` — RECURRENCE #${r.recurrence.occurrences}, last seen ${r.recurrence.last_seen}` : r.recurrence.persisted ? " — first occurrence" : " — memory store not configured"}`,
    r.degraded ? `**Degraded:** ${r.data_gaps.map((g) => `${g.source} (${g.reason})`).join(", ")}` : "",
    "",
    "### Involuntary causes",
    mdTable(
      ["cause", "count", "share", "MRR", "recoverable", "top decline codes"],
      r.causes.map((c) => [c.cause, c.count, pct(c.share), money(c.mrr, cur), money(c.recoverable_mrr, cur), c.top_codes.map(([k, n]) => `${k}×${n}`).join(", ")]),
    ),
    "",
    "### Impact",
    mdTable(
      ["metric", "value"],
      [
        ["MRR lost", money(r.impact.mrr_lost, cur)],
        ["ARR lost", money(r.impact.arr_lost, cur)],
        ["involuntary / voluntary / dispute / unknown", [r.impact.involuntary_mrr, r.impact.voluntary_mrr, r.impact.dispute_mrr, r.impact.unknown_mrr].map((x) => money(x, cur)).join(" / ")],
        ["infra-linked MRR", money(r.impact.infra_linked_mrr, cur)],
        ["recoverable (prior-weighted)", money(r.impact.recoverable_mrr, cur)],
        ["at risk (open dunning)", `${money(r.impact.at_risk_mrr, cur)} in ${r.impact.at_risk_invoices} invoices`],
      ],
    ),
    "",
    "### Infra sources",
    mdTable(
      ["source", "onset", "episodes", "overlap", "lift", "r", "top path"],
      Object.entries(j.per_source).map(([k, s]) => [k, s.onset ?? "-", s.episodes.length, pct(s.overlap_share), s.lift, s.pearson_r, s.top_paths?.[0] ? `${s.top_paths[0].path} (${pct(s.top_paths[0].error_rate, 1)})` : "-"]),
    ),
    "",
    "### Top recoverable subscriptions",
    mdTable(
      ["subscription", "cause", "MRR", "P(recover)", "infra"],
      r.top_recoverable.slice(0, 10).map((x) => [x.subscription, x.cause ?? "-", money(x.mrr, cur), x.recovery_p, x.infra_linked ? "yes" : "no"]),
    ),
  ];
  return lines.filter((l) => l !== "").join("\n");
}
