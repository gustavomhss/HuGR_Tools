import type { NextAction, SkillBlock } from "@hugr-datadog/shared/incident";
import { money } from "@hugr-datadog/shared/incident";
import type { DisputePortfolioReviewParams } from "./schema.js";
import type { DisputePortfolioResult } from "./types.js";

export function buildSkill(r: DisputePortfolioResult, p: DisputePortfolioReviewParams): SkillBlock {
  const ids = (rec: string) => r.decisions.filter((d) => d.recommendation === rec).map((d) => d.dispute);
  const urgent = r.decisions.filter((d) => d.recommendation === "FIGHT" && d.hours_left !== null && d.hours_left <= 48).map((d) => d.dispute);
  const dupes = r.decisions.filter((d) => d.factors.some((f) => f.factor === "duplicate_sibling_unrefunded" || f.factor === "edge_5xx_at_charge_time"));
  const actions: NextAction[] = [
    {
      when: `FIGHT disputes due within 48h (now ${urgent.length})`,
      triggered: urgent.length > 0,
      priority: "P0",
      action: "Submit evidence today for these, highest EV first: receipt, delivery/usage logs, customer communication, 3DS/AVS/CVC results. Use POST /v1/disputes/{id} with evidence and submit=true.",
      params: { disputes: urgent },
    },
    {
      when: `recommendation == FIGHT (now ${ids("FIGHT").length}, EV +${money(r.portfolio.ev_total_fight, r.currency)})`,
      triggered: ids("FIGHT").length > 0,
      priority: "P1",
      action: "Queue evidence collection for all FIGHT disputes in deadline order.",
      params: { disputes: ids("FIGHT") },
    },
    {
      when: `recommendation == ACCEPT (now ${ids("ACCEPT").length})`,
      triggered: ids("ACCEPT").length > 0,
      priority: "P2",
      action: "Close these (POST /v1/disputes/{id}/close). Fighting has negative expected value given your own history; spend the effort elsewhere.",
      params: { disputes: ids("ACCEPT") },
    },
    {
      when: `recommendation == REFUND_INQUIRY (now ${ids("REFUND_INQUIRY").length})`,
      triggered: ids("REFUND_INQUIRY").length > 0,
      priority: "P1",
      action: "Refund these inquiries now (POST /v1/refunds charge=…) — it prevents escalation to a chargeback and the dispute fee.",
      params: { disputes: ids("REFUND_INQUIRY") },
    },
    {
      when: `duplicate twin charge or checkout 5xx at charge time (now ${dupes.length})`,
      triggered: dupes.length > 0,
      priority: "P0",
      action: "These customers were genuinely double-charged / got an error after paying (orphaned charge). Accept + refund the twin, then run stripe_ops_charge_refund_resolver over the same period to find undisputed victims and fix checkout idempotency.",
      params: { disputes: dupes.map((d) => d.dispute) },
    },
    {
      when: `intake onset detected (${r.intake.onset ? r.intake.onset.at : "none"})`,
      triggered: r.intake.onset !== null,
      priority: "P1",
      action: `Dispute intake spiked; top recent reasons ${r.intake.top_reasons_recent.map(([k, n]) => `${k}×${n}`).join(", ")}. If 'fraudulent' dominates: enable 3DS for risky segments / tighten Radar; if 'product_not_received'/'subscription_canceled': check fulfillment & cancellation UX.`,
    },
    {
      when: "history_size < 20 closed disputes",
      triggered: r.history.closed < 20,
      priority: "P2",
      action: `Win rates lean on the prior (k=${p.prior_strength}); widen history_days or treat P(win) as rough.`,
    },
  ];
  return {
    intent: "Decide, per open Stripe dispute, whether to fight or accept using YOUR OWN historical win rate by reason, adjusted by charge evidence and cross-system context, and price the portfolio in expected value.",
    how_to_read: [
      "decision: how many to fight vs accept, money at stake, expected recovery and net EV; deadline pressure; intake trend.",
      "decisions[] is sorted by deadline; each has p_win, ev_fight (minor units) and why.",
      "p_win = sigmoid(logit(reason win rate, Beta-smoothed) + Σ evidence logits).",
      "EV(fight) = P·amount − effort − counter_fee·(1−P if refunded on win); EV(accept) = 0.",
      "history.backtest.skill > 0 means per-reason rates beat a single global rate on your past disputes.",
    ],
    next_actions: actions,
    caveats: [
      "Payment disputes (/v1/disputes), not Issuing disputes.",
      "Evidence logits (3DS +1.5, CVC pass +0.3/fail −0.8, AVS +0.2, Radar elevated −0.4/highest −0.9, duplicate twin −2.5, edge 5xx at charge −1.0) are expert priors, not learned.",
      "Dispute fees already debited are sunk and excluded from EV; set economics.* to your real costs.",
      "Edge/app checks run only for the top edge_check_max disputes by amount, ±10 min around the charge; edge analytics retention limits how old a charge can be checked.",
      "Network-specific rules (Visa CE 3.0, Mastercard collaboration) can change P(win) materially.",
    ],
  };
}
