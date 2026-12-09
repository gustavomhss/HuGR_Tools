export const meta = {
  name: "stripe_cancellation_spike_analysis" as const,
  description: `Explains a subscription cancellation spike and prices it. Pulls in parallel: Stripe customer.subscription.deleted events (window + trailing baseline), invoice.payment_failed and charge.failed (dunning history + decline codes), Cloudflare edge 5xx on billing/checkout paths (GraphQL Analytics) and Datadog app errors (metric or log query).
JOINS: involuntary churn (reason=payment_failed) and payment failures × edge/app error episodes (bucket alignment, overlap share, lift, Pearson r, best lag) and per subscription (was a failure or the cancel inside an outage?).
RETURNS: a one-sentence decision with numbers, verdict (INFRA_DRIVEN / PAYMENT_DRIVEN involuntary, VOLUNTARY, MIXED, NO_SPIKE), onset vs baseline (z, ratio, lead/lag vs infra), decline-cause breakdown, MRR lost (normalized monthly, coupons, quantity) split voluntary/involuntary/infra-linked, recoverable and at-risk MRR, top recoverable subscriptions, a recurrence fingerprint, explained confidence, and a SKILL block with conditional next actions.
USE WHEN: churn/cancellations jump, MRR drops overnight, or billing-page errors may have blocked customers from paying.
DO NOT USE: for a single customer's cancellation (use a customer lookup), for decline-rate triage without churn (stripe_payment_decline_triage), or for cohort/LTV analysis over months.
Requires Stripe (read: events). Cloudflare (cf_zone_tag) and Datadog (dd_*_query) are optional; without them the tool runs degraded and says so.`,
};
