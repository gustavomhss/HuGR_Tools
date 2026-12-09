import type { Confidence, DataGap } from "@hugr-datadog/shared/incident";
import { duration, mdTable, money, pct, range, sampleScore, scoreConfidence } from "@hugr-datadog/shared/incident";
import { infraLabel, mainEpisode } from "../../incident/infra.js";
import type { ChargeRefundResult, Verdict } from "./types.js";

type Partial = Omit<ChargeRefundResult, "decision" | "recurrence" | "confidence">;

export function decide(c: ChargeRefundResult["counts"], refundIssues: number, infra: boolean): Verdict {
  if (c.clusters === 0 && c.paid_no_order === 0) return refundIssues > 0 ? "REFUND_PIPELINE_ISSUE" : "CLEAN";
  if (infra && (c.orphaned_share >= 0.5 || c.paid_no_order >= 3)) return "ORPHANED_CHARGES_FROM_EDGE_FAILURE";
  if (c.clusters >= 3) return "CLIENT_SIDE_DUPLICATES";
  if (refundIssues > c.clusters) return "REFUND_PIPELINE_ISSUE";
  return "ISOLATED_CASES";
}

export function decisionSentence(r: Partial, hours: number): string {
  const cur = r.currency;
  const c = r.counts;
  const i = r.impact;
  const parts: string[] = [];
  if (c.clusters === 0) parts.push(`No duplicate charges in the last ${hours}h (${c.succeeded} succeeded charges checked)`);
  else parts.push(`${c.customers_affected} customer(s) were double-charged in the last ${hours}h (${c.excess_charges} excess charges, ${money(i.excess_total, cur)})`);
  const ep = mainEpisode(r.join.episodes);
  if (c.clusters > 0 && r.join.available) {
    const lag = r.onset?.lead_lag_vs_infra_sec;
    const lagTxt = lag === null || lag === undefined ? "" : `, duplicates began ${duration(lag)} ${lag >= 0 ? "after" : "BEFORE"} infra onset`;
    parts.push(
      ep && c.orphaned_clusters > 0
        ? `${c.orphaned_clusters} of ${c.clusters} clusters (${pct(c.orphaned_share)}) started during the ${range(ep[0], ep[1])} ${infraLabel(r.join)} → orphaned_charge (Stripe succeeded, client got an error and retried${lagTxt})`
        : `none overlap an edge/app error episode → client-side (${r.clusters.filter((x) => x.pattern === "CLIENT_DOUBLE_SUBMIT").length} double-submits, ${r.clusters.filter((x) => x.pattern === "RETRY_WITHOUT_IDEMPOTENCY").length} non-idempotent retries)`,
    );
  } else if (c.clusters > 0) parts.push("edge/app join unavailable, orphaned-charge share unknown");
  if (c.paid_no_order) parts.push(`${c.paid_no_order} paid charge(s) during the outage have no order (${money(i.paid_no_order_amount, cur)})`);
  if (c.clusters) parts.push(`${money(i.excess_open, cur)} still unrefunded (dispute exposure ≈ ${money(i.dispute_exposure, cur)})`);
  if (r.refund_issues.length) parts.push(`${r.refund_issues.length} refund(s) failed/stuck (${money(i.refund_issue_amount, cur)})`);
  return `${parts.join("; ")}.`;
}

export function buildConfidence(r: Partial, gaps: DataGap[]): Confidence {
  const strength = r.join.combined?.strength ?? 0;
  const orphanVerdict = r.verdict === "ORPHANED_CHARGES_FROM_EDGE_FAILURE";
  return scoreConfidence(
    [
      { name: "sample_size", weight: 0.25, score: r.counts.clusters === 0 ? sampleScore(r.counts.succeeded, 50) : sampleScore(r.counts.clusters, 5), reason: `${r.counts.clusters} clusters over ${r.counts.succeeded} succeeded charges` },
      {
        name: "join_decisiveness",
        weight: 0.35,
        score: !r.join.available ? 0 : r.counts.clusters === 0 ? 1 : orphanVerdict ? Math.max(strength, r.counts.orphaned_share) : 1 - strength,
        reason: !r.join.available ? "no infra signal" : `join strength ${strength}, orphaned share ${pct(r.counts.orphaned_share)}`,
      },
      { name: "payer_identity", weight: 0.15, score: r.counts.succeeded === 0 ? 1 : r.counts.identifiable_share, reason: `${pct(r.counts.identifiable_share)} of succeeded charges have a payer key (customer → card fingerprint → email)` },
      { name: "refund_visibility", weight: 0.15, score: gaps.some((g) => g.source === "refunds") ? 0 : 1, reason: "refund list read" },
      { name: "completeness", weight: 0.1, score: r.truncated_sources.length ? 0.5 : 1, reason: r.truncated_sources.length ? `truncated: ${r.truncated_sources.join(",")}` : "all pages read" },
    ],
    gaps,
  );
}

export function renderContent(r: ChargeRefundResult): string {
  const cur = r.currency;
  return [
    `## ${r.verdict} — confidence ${r.confidence.score} (${r.confidence.level})`,
    `**${r.decision}**`,
    "",
    `**Onset:** ${r.onset ? `${r.onset.at} (z=${r.onset.z}); infra onset ${r.join.infra_onset?.at ?? "n/a"}; lead/lag ${r.onset.lead_lag_vs_infra_sec ?? "n/a"}s` : "no duplicate burst"}`,
    `**Join:** ${r.join.available ? `overlap ${pct(r.join.combined?.overlap_share ?? 0)}, lift ${r.join.combined?.lift}, r=${r.join.combined?.pearson_r}; statuses ${(r.join.per_source.cloudflare?.top_statuses ?? []).map(([s, n]) => `${s}×${n}`).join(", ") || "-"}` : "unavailable"}`,
    `**Memory:** ${r.fingerprint.id}${r.recurrence.seen_before ? ` — RECURRENCE #${r.recurrence.occurrences}` : ""}`,
    r.degraded ? `**Degraded:** ${r.data_gaps.map((g) => `${g.source} (${g.reason})`).join(", ")}` : "",
    r.focus ? `**Focus (${r.focus.charges.join(", ")}):** ${r.focus.pattern} / ${r.focus.state} — ${r.focus.why}` : "",
    "",
    "### Duplicate clusters",
    mdTable(
      ["first at", "payer", "amount", "charges", "gap", "pattern", "state", "open excess", "refund"],
      r.clusters.slice(0, 25).map((c) => [c.first_at, c.payer, money(c.amount, c.currency), c.charges.length, `${c.gap_sec}s`, c.pattern, c.state, money(c.excess_open, c.currency), c.refund_candidates.join(" ") || "-"]),
    ),
    "",
    "### Refund issues",
    mdTable(["refund", "amount", "kind", "age h", "reason", "fix"], r.refund_issues.slice(0, 15).map((i) => [i.refund, money(i.amount, cur), i.kind, i.age_hours, i.failure_reason ?? "-", i.fix])),
  ]
    .filter((l) => l !== "")
    .join("\n");
}
