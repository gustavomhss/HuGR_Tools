export const meta = {
  name: "stripe_webhook_delivery_lag_vs_edge" as const,
  description: `Explains why Stripe webhooks are late or undelivered by joining Stripe's delivery backlog to what your edge and app actually returned. Replaces stripe_webhook_health_investigation.
PULLS: Stripe webhook endpoints (status, URL, enabled_events), events in the window (pending_webhooks) + delivery_success=false events (complete backlog); then in parallel Cloudflare edge status/latency on the webhook URL host+path and Datadog errors for the webhook handler.
JOINS: pending-event time series × edge 5xx/4xx/latency buckets (overlap, lift, r, lead/lag); pending event types × endpoint subscriptions (exclusive attribution); endpoint URL × edge byPath (per-endpoint error/rejection rate).
RETURNS: decision sentence with numbers, verdict (ENDPOINT_DISABLED / RECEIVER_REJECTING_WAF (403) / RECEIVER_REJECTING_SIGNATURE (400/401) / RECEIVER_5XX / RECEIVER_TIMEOUT / NO_EDGE_TRAFFIC / STRIPE_SIDE_DELAY / HEALTHY), backlog lag p50/p95/max, events expiring before Stripe's retry horizon (ids to resend), money in pending financial events, suspect endpoint ranking, onset, fingerprint + recurrence, explained confidence, SKILL block with conditional next actions.
USE WHEN: orders/subscriptions not provisioning, "webhook delayed" alerts, Stripe emails about failing endpoints, after a deploy/WAF change on the receiver.
DO NOT USE: for outbound webhooks you send, or for Connect accounts' endpoints (run with that account's key).
Stripe required; Cloudflare/Datadog optional (degraded without them).`,
};
