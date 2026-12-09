export const meta = {
  name: "stripe_dispute_portfolio_review" as const,
  description: `Tells you which open Stripe payment disputes to FIGHT and which to ACCEPT, with expected value per dispute and for the portfolio.
PULLS: all disputes created in history_days (expand charge) → your own closed win rate per reason (Beta-smoothed, leave-one-out backtested); dispute intake per day vs older baseline (onset); for the largest duplicate/product_not_received/fraudulent disputes, in parallel: sibling charges (same customer+amount within 10 min = real duplicate), Cloudflare checkout 5xx and Datadog payment errors ±10 min around the charge (orphaned-charge pattern).
RETURNS: decision sentence ("fight X ($ at stake, EV +$), accept Y (EV avoided), refund Z inquiries, N due <48h"), per-dispute P(win) with evidence factors, EV(fight) vs EV(accept), recommendation (FIGHT / ACCEPT / REFUND_INQUIRY / MISSED_DEADLINE) and why, win-rate table by reason, intake onset, fingerprint + recurrence, explained confidence, and a SKILL block with conditional next actions.
USE WHEN: triaging the dispute queue, weekly dispute review, or after a dispute spike.
DO NOT USE: for Stripe Issuing (cardholder) disputes, for drafting the evidence text itself, or to find double charges nobody disputed (use stripe_ops_charge_refund_resolver).
Stripe required; Cloudflare/Datadog optional (degraded without them).`,
};
