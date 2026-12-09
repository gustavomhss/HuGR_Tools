export const meta = {
  name: "stripe_ops_charge_refund_resolver" as const,
  description: `Resolves "I was charged twice" / "I paid but have no order" / "where is my refund" at incident scale and proves the cause.
PULLS in parallel: Stripe charges in the window (optionally one customer), refunds (lookback), Cloudflare edge 5xx on checkout paths, Datadog checkout/app errors.
JOINS: clusters succeeded charges by payer (customer → card fingerprint → email) + amount within duplicate_window_sec, then aligns each cluster and the excess-charge time series with infra error episodes (overlap, lift, Pearson r, lead/lag) to detect the orphaned_charge pattern: Stripe succeeded while the client got a 5xx/timeout and retried (or no order was created).
RETURNS: decision sentence with numbers, verdict (ORPHANED_CHARGES_FROM_EDGE_FAILURE / CLIENT_SIDE_DUPLICATES / REFUND_PIPELINE_ISSUE / ISOLATED_CASES / CLEAN), clusters with pattern (ORPHANED_CHARGE / CLIENT_DOUBLE_SUBMIT / RETRY_WITHOUT_IDEMPOTENCY / DISTINCT_ORDERS), state and exact refund_candidates, paid-without-order charges, failed/stuck refunds with fixes, $ excess/unrefunded/dispute exposure, onset, fingerprint + recurrence, explained confidence, SKILL block.
USE WHEN: support sees double-charge tickets, after a checkout outage, or a refund is reported missing.
DO NOT USE: to analyze declines (stripe_payment_decline_triage) or for already-disputed charges strategy (stripe_dispute_portfolio_review). Read-only: never issues refunds.
Stripe required; Cloudflare/Datadog optional (degraded without them).`,
};
