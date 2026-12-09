// stripe_dispute_portfolio_review — "fight these X, accept these Y" with expected value.
import type { StripeDispute } from "../../incident/types.js";
import type { IncidentResult } from "@hugr-datadog/shared/incident";
import { buildFingerprint, hourBand, inc, iso, mixSignature, recallAndRemember, round, safeDiv, topN, ToolExecutionError, withSkill } from "@hugr-datadog/shared/incident";
import { computeOnset } from "../../incident/onset.js";
import type { StripeToolContext } from "../../incident/context.js";
import { crossChecks, fetchDisputes } from "./fetchers.js";
import { meta } from "./meta.js";
import { adjust, backtest, chargeOf, evidenceFactors, expectedValues, OPEN_STATUSES, reasonStats } from "./model.js";
import { buildConfidence, decisionSentence, renderContent } from "./render.js";
import type { DisputePortfolioReviewParams } from "./schema.js";
import { buildSkill } from "./skill.js";
import type { DisputePortfolioResult, OpenDisputeDecision, Recommendation } from "./types.js";

export async function runDisputePortfolioReview(p: DisputePortfolioReviewParams, ctx: StripeToolContext): Promise<IncidentResult> {
  const now = p.window_end ?? Math.floor(ctx.now() / 1000);
  const histStart = now - p.history_days * 86400;
  const listing = fetchDisputes(ctx, histStart, now, p.max_pages);
  if (!listing) throw new ToolExecutionError("missing_credentials", "Stripe client not configured.", "Set STRIPE_API_KEY (read: disputes, charges).");
  let all: StripeDispute[];
  let truncated: boolean;
  try {
    const r = await listing;
    all = r.data;
    truncated = r.truncated;
  } catch (e) {
    throw new ToolExecutionError("required_source_failed", `Stripe disputes unavailable: ${(e as Error).message}`, "Check key scope (disputes:read).");
  }

  // 1. Own history → per-reason Beta-smoothed win rates + leave-one-out backtest.
  const { global, byReason } = reasonStats(all, p.prior_strength);
  const bt = backtest(all, p.prior_strength);

  // 2. Intake onset: disputes/day in recent window vs older baseline.
  const recentStart = now - p.recent_days * 86400;
  const created = all.map((d) => d.created);
  const onset = computeOnset(
    created.filter((t) => t >= recentStart),
    created.filter((t) => t < recentStart),
    { start: recentStart, end: now },
    { start: histStart, end: recentStart },
    86400,
    { z: 3, minCount: 3, ratio: 2 },
  );
  const recentReasons: Record<string, number> = {};
  for (const d of all) if (d.created >= recentStart) inc(recentReasons, d.reason);

  // 3. Open disputes → cross-system checks (duplicate sibling charge, edge/app errors at charge time).
  const open = all.filter((d) => OPEN_STATUSES.has(d.status));
  const targets = open
    .map((d) => ({ dispute: d, charge: chargeOf(d) }))
    .filter((x): x is { dispute: StripeDispute; charge: NonNullable<typeof x.charge> } => x.charge !== null)
    .filter((x) => x.dispute.reason === "duplicate" || x.dispute.reason === "product_not_received")
    .sort((a, b) => b.dispute.amount - a.dispute.amount)
    .slice(0, p.edge_check_max);
  const checks = await crossChecks(ctx, p, targets);

  // 4. Score each open dispute: P(win) → EV → recommendation.
  const curMix: Record<string, number> = {};
  for (const d of open) inc(curMix, d.currency, d.amount);
  const currency = topN(curMix, 1)[0]?.[0] ?? all[0]?.currency ?? "usd";
  const decisions: OpenDisputeDecision[] = open.map((d) => {
    const ch = chargeOf(d);
    const base = byReason.get(d.reason)?.win_rate ?? global;
    const factors = evidenceFactors(d, ch, { duplicateSibling: checks.duplicateSibling.get(d.id) ?? false, edgeErrorAtCharge: checks.edgeError.get(d.id) ?? false });
    const pw = adjust(base, factors);
    const ev = expectedValues(d.amount, pw, p.economics);
    const due = d.evidence_details?.due_by ?? null;
    const hoursLeft = due === null ? null : round((due - now) / 3600, 1);
    let rec: Recommendation;
    let why: string;
    if (hoursLeft !== null && hoursLeft < p.economics.min_hours_to_respond) {
      rec = "MISSED_DEADLINE";
      why = `${hoursLeft}h left (< ${p.economics.min_hours_to_respond}h): not enough time to assemble evidence`;
    } else if (d.status === "warning_needs_response" && d.is_charge_refundable && ev.fight <= 0) {
      rec = "REFUND_INQUIRY";
      why = `inquiry with EV ${ev.fight} ≤ 0: refunding now avoids escalation to a chargeback + dispute fee`;
    } else if (ev.fight > ev.accept) {
      rec = "FIGHT";
      why = `P(win) ${pw} × ${d.amount} − costs = EV +${ev.fight}`;
    } else {
      rec = "ACCEPT";
      why = `EV of fighting ${ev.fight} ≤ 0 (P(win) ${pw}${factors.length ? `; ${factors.map((f) => f.factor).join(", ")}` : ""})`;
    }
    return {
      dispute: d.id,
      charge: ch?.id ?? (typeof d.charge === "string" ? d.charge : ""),
      reason: d.reason,
      status: d.status,
      amount: d.amount,
      currency: d.currency,
      due_by: iso(due),
      hours_left: hoursLeft,
      base_p_win: base,
      p_win: pw,
      factors,
      ev_fight: ev.fight,
      ev_accept: ev.accept,
      recommendation: rec,
      why,
    };
  });
  decisions.sort((a, b) => (a.hours_left ?? 1e9) - (b.hours_left ?? 1e9));

  const inCur = decisions.filter((d) => d.currency === currency);
  const sum = (f: (d: OpenDisputeDecision) => boolean, g: (d: OpenDisputeDecision) => number): number => inCur.filter(f).reduce((a, d) => a + g(d), 0);
  const isF = (d: OpenDisputeDecision): boolean => d.recommendation === "FIGHT";
  const isA = (d: OpenDisputeDecision): boolean => d.recommendation === "ACCEPT";
  const portfolio: DisputePortfolioResult["portfolio"] = {
    open: decisions.length,
    fight: decisions.filter(isF).length,
    accept: decisions.filter(isA).length,
    refund_inquiry: decisions.filter((d) => d.recommendation === "REFUND_INQUIRY").length,
    missed: decisions.filter((d) => d.recommendation === "MISSED_DEADLINE").length,
    at_stake: sum(() => true, (d) => d.amount),
    fight_amount: sum(isF, (d) => d.amount),
    accept_amount: sum(isA, (d) => d.amount),
    expected_recovery: Math.round(sum(isF, (d) => d.p_win * d.amount)),
    ev_total_fight: sum(isF, (d) => d.ev_fight),
    ev_avoided_by_accepting: -sum(isA, (d) => d.ev_fight),
    due_48h: decisions.filter((d) => d.hours_left !== null && d.hours_left <= 48 && d.recommendation === "FIGHT").length,
  };

  const reasonMix: Record<string, number> = {};
  for (const d of open) inc(reasonMix, d.reason);
  const fingerprint = buildFingerprint("disputes", {
    open_reason_mix: mixSignature(reasonMix),
    recent_reason_mix: mixSignature(recentReasons),
    intake_spike: onset.onset !== null,
    onset_band: hourBand(onset.onset?.ts),
    edge_linked: [...checks.edgeError.values()].some(Boolean),
    duplicate_siblings: [...checks.duplicateSibling.values()].some(Boolean),
  });
  const partial: Omit<DisputePortfolioResult, "decision" | "recurrence" | "confidence"> = {
    tool: "stripe_dispute_portfolio_review",
    currency,
    portfolio,
    history: { closed: [...byReason.values()].reduce((a, s) => a + s.closed, 0), global_win_rate: global, by_reason: [...byReason.values()].sort((a, b) => b.closed - a.closed), backtest: bt },
    intake: {
      recent_per_day: round(safeDiv(created.filter((t) => t >= recentStart).length, p.recent_days), 2),
      baseline_per_day: round(safeDiv(created.filter((t) => t < recentStart).length, p.history_days - p.recent_days), 2),
      ratio: onset.rate_ratio,
      onset: onset.onset ? { at: onset.onset.at, z: onset.onset.z, value: onset.onset.value } : null,
      top_reasons_recent: topN(recentReasons, 4),
    },
    join: {
      checked: checks.checked,
      edge_error_at_charge: [...checks.edgeError.values()].filter(Boolean).length,
      duplicate_sibling_found: [...checks.duplicateSibling.values()].filter(Boolean).length,
      sources: checks.sources,
    },
    decisions,
    fingerprint,
    degraded: checks.gaps.length > 0,
    data_gaps: checks.gaps,
    truncated,
  };
  const decision = decisionSentence(partial, p);
  const recurrence = await recallAndRemember(ctx.memory, meta.name, fingerprint.id, decision, ctx.now());
  const confidence = buildConfidence(partial);
  const result: DisputePortfolioResult = { ...partial, decision, recurrence, confidence };
  return withSkill({ content: renderContent(result), structured: result }, buildSkill(result, p));
}
