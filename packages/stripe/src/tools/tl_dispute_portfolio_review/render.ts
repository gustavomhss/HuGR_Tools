import type { Confidence } from "@hugr-datadog/shared/incident";
import { mdTable, money, pct, sampleScore, scoreConfidence } from "@hugr-datadog/shared/incident";
import type { DisputePortfolioReviewParams } from "./schema.js";
import type { DisputePortfolioResult } from "./types.js";

type Partial = Omit<DisputePortfolioResult, "decision" | "recurrence" | "confidence">;

export function decisionSentence(r: Partial, p: DisputePortfolioReviewParams): string {
  const c = r.currency;
  const f = r.portfolio;
  if (f.open === 0) {
    return `No open disputes need a response; history win rate ${pct(r.history.global_win_rate)} over ${r.history.closed} closed disputes; intake ${r.intake.recent_per_day}/day (${r.intake.ratio ?? "n/a"}× baseline).`;
  }
  const costs = `after ${money(p.economics.counter_fee_cents, c)} counter fee and ${money(p.economics.effort_cost_cents, c)} effort each`;
  const parts = [
    `Fight ${f.fight} of ${f.open} open disputes (${money(f.fight_amount, c)} at stake → expected recovery ${money(f.expected_recovery, c)}, net EV +${money(f.ev_total_fight, c)} ${costs})`,
    `accept ${f.accept} (${money(f.accept_amount, c)}; fighting them would lose ${money(f.ev_avoided_by_accepting, c)} EV)`,
  ];
  if (f.refund_inquiry) parts.push(`refund ${f.refund_inquiry} inquir${f.refund_inquiry === 1 ? "y" : "ies"} before they become chargebacks`);
  if (f.missed) parts.push(`${f.missed} too close to the deadline to fight`);
  if (f.due_48h) parts.push(`${f.due_48h} FIGHT case(s) due in <48h`);
  if (r.join.duplicate_sibling_found || r.join.edge_error_at_charge)
    parts.push(`${r.join.duplicate_sibling_found} duplicate dispute(s) have a real unrefunded twin charge and ${r.join.edge_error_at_charge} charge(s) happened during a checkout 5xx burst (orphaned-charge pattern)`);
  const top = r.intake.top_reasons_recent[0];
  const intake = r.intake.onset
    ? `Intake ${r.intake.ratio}× baseline (onset ${r.intake.onset.at.slice(0, 10)})${top ? `, led by ${top[0]} (${top[1]})` : ""}`
    : `Intake ${r.intake.recent_per_day}/day (${r.intake.ratio ?? "n/a"}× baseline, no spike)`;
  return `${parts.join("; ")}. ${intake}; your win rate ${pct(r.history.global_win_rate)} (n=${r.history.closed}, backtest skill ${r.history.backtest.skill}).`;
}

export function buildConfidence(r: Partial): Confidence {
  const open = r.decisions;
  const covered = open.filter((d) => (r.history.by_reason.find((s) => s.reason === d.reason)?.closed ?? 0) >= 5).length;
  const decisive = open.filter((d) => Math.abs(d.ev_fight) >= 0.1 * d.amount).length;
  const withCharge = open.filter((d) => d.charge.startsWith("ch_") || d.charge.startsWith("py_")).length;
  return scoreConfidence(
    [
      { name: "history_size", weight: 0.3, score: sampleScore(r.history.closed, 30), reason: `${r.history.closed} closed disputes (n/(n+30))` },
      { name: "model_skill", weight: 0.2, score: 0.5 + r.history.backtest.skill, reason: `leave-one-out Brier ${r.history.backtest.brier} vs global ${r.history.backtest.brier_baseline}` },
      { name: "reason_coverage", weight: 0.2, score: open.length ? covered / open.length : 1, reason: `${covered}/${open.length} open disputes have ≥5 closed same-reason disputes` },
      { name: "decisiveness", weight: 0.2, score: open.length ? decisive / open.length : 1, reason: `${decisive}/${open.length} decisions have |EV| ≥ 10% of amount` },
      { name: "completeness", weight: 0.1, score: (r.truncated ? 0.5 : 1) * (open.length ? withCharge / open.length : 1), reason: `${r.truncated ? "history truncated; " : ""}${withCharge}/${open.length} with charge details` },
    ],
    r.data_gaps,
    0.9,
  );
}

export function renderContent(r: DisputePortfolioResult): string {
  const c = r.currency;
  return [
    `## Dispute portfolio — confidence ${r.confidence.score} (${r.confidence.level})`,
    `**${r.decision}**`,
    "",
    `**Onset:** ${r.intake.onset ? `${r.intake.onset.at} (z=${r.intake.onset.z}, ${r.intake.onset.value}/day)` : "no intake spike"} · **Join:** ${r.join.checked} checked; ${r.join.duplicate_sibling_found} duplicate twins; ${r.join.edge_error_at_charge} edge/app errors at charge time (${r.join.sources.join("+") || "no infra sources"})`,
    `**Memory:** ${r.fingerprint.id}${r.recurrence.seen_before ? ` — RECURRENCE #${r.recurrence.occurrences}` : ""}`,
    r.degraded ? `**Degraded:** ${r.data_gaps.map((g) => `${g.source} (${g.reason})`).join(", ")}` : "",
    "",
    "### Decisions (soonest deadline first)",
    mdTable(
      ["dispute", "reason", "amount", "due (h)", "P(win)", "EV fight", "do", "why"],
      r.decisions.slice(0, 25).map((d) => [d.dispute, d.reason, money(d.amount, d.currency), d.hours_left ?? "-", d.p_win, money(d.ev_fight, d.currency), d.recommendation, d.why]),
    ),
    "",
    "### Your win rate by reason",
    mdTable(
      ["reason", "closed", "won", "raw", "smoothed", "$ won", "$ lost"],
      r.history.by_reason.map((s) => [s.reason, s.closed, s.won, s.raw_win_rate === null ? "-" : pct(s.raw_win_rate), pct(s.win_rate), money(s.amount_won, c), money(s.amount_lost, c)]),
    ),
  ]
    .filter((l) => l !== "")
    .join("\n");
}
