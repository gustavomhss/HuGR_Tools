import type { NextAction, SkillBlock } from "@hugr-datadog/shared/incident";
import type { WebhookDeliveryLagVsEdgeParams } from "./schema.js";
import type { WebhookLagResult } from "./types.js";

export function buildSkill(r: WebhookLagResult, p: WebhookDeliveryLagVsEdgeParams): SkillBlock {
  const ep = r.endpoints[0];
  const is = (v: WebhookLagResult["verdict"]): boolean => r.verdict === v;
  const actions: NextAction[] = [
    {
      when: `expiring_soon > 0 (now ${r.delivery.expiring_soon})`,
      triggered: r.delivery.expiring_soon > 0,
      priority: "P0",
      action: `These events exhaust Stripe retries within ${p.expiring_within_hours}h. AFTER fixing the receiver, resend each: \`stripe events resend <evt> --webhook-endpoint ${ep?.id ?? "<we_id>"}\` (or reconcile from the API).`,
      params: { event_ids: r.impact.expiring_event_ids, endpoint: ep?.id },
    },
    {
      when: "verdict == RECEIVER_REJECTING_WAF",
      triggered: is("RECEIVER_REJECTING_WAF"),
      priority: "P0",
      action: `Add a Cloudflare WAF skip rule for path ${ep?.path ?? "<webhook path>"} limited to Stripe webhook IPs (https://stripe.com/files/ips/ips_webhooks.json); disable Bot Fight Mode / rate limiting on that path. Stripe retries automatically once it gets 2xx.`,
    },
    {
      when: "verdict == RECEIVER_REJECTING_SIGNATURE",
      triggered: is("RECEIVER_REJECTING_SIGNATURE"),
      priority: "P0",
      action: "Compare the deployed webhook signing secret (whsec_…) with the endpoint's secret in the Dashboard; check that the raw body reaches the verifier unmodified (no JSON re-serialization by a proxy/framework). Roll back the last receiver deploy if it coincides with onset.",
    },
    {
      when: "verdict == RECEIVER_5XX",
      triggered: is("RECEIVER_5XX"),
      priority: "P0",
      action: "Fix the receiver errors (see Datadog/APM for the handler); Stripe will retry pending events automatically for up to 3 days. If a single event type fails, guard that handler so others return 2xx.",
    },
    {
      when: "verdict == RECEIVER_TIMEOUT",
      triggered: is("RECEIVER_TIMEOUT"),
      priority: "P0",
      action: "Return 2xx immediately after signature verification and enqueue processing (queue/worker); move slow side effects (emails, provisioning, DB fan-out) off the request path.",
    },
    {
      when: "verdict == NO_EDGE_TRAFFIC",
      triggered: is("NO_EDGE_TRAFFIC"),
      priority: "P0",
      action: `Verify DNS + TLS for ${ep?.host ?? "the endpoint host"} from the public internet and that the endpoint URL in Stripe matches the deployed route; check the Dashboard delivery log for the connection error.`,
    },
    {
      when: "verdict == ENDPOINT_DISABLED",
      triggered: is("ENDPOINT_DISABLED"),
      priority: "P0",
      action: "Fix the receiver, re-enable the endpoint (POST /v1/webhook_endpoints/{id} disabled=false), then backfill: list events since disablement and process them via the API (disabled endpoints get no retries).",
    },
    {
      when: "verdict == STRIPE_SIDE_DELAY",
      triggered: is("STRIPE_SIDE_DELAY"),
      priority: "P1",
      action: "Check status.stripe.com and the Dashboard delivery log; meanwhile poll critical objects (PaymentIntents/Invoices) via the API to unblock fulfillment.",
    },
    {
      when: "money_in_pending > 0",
      triggered: r.impact.money_in_pending > 0,
      priority: "P1",
      action: "Unblock customers now: fetch the pending payment/invoice objects via the API and fulfill idempotently instead of waiting for retries.",
    },
    {
      when: "degraded (no Cloudflare edge data)",
      triggered: r.data_gaps.some((g) => g.source === "cloudflare"),
      priority: "P2",
      action: "Provide cf_zone_tag for the receiver's zone to see what Stripe actually got (status/latency); without it the cause is inferred.",
    },
  ];
  return {
    intent: "Explain Stripe webhook delivery lag/backlog by what the receiver's edge and app actually returned, quantify the business impact, and list the events that must be resent before Stripe gives up.",
    how_to_read: [
      "decision: backlog size and share, p95 lag, events about to exhaust retries, the cause at the edge, and money stuck in pending events.",
      "verdict maps 1:1 to a fix: WAF (403/429) → skip rule; SIGNATURE (400/401) → secret/raw body; 5XX → handler bug; TIMEOUT → ack fast; NO_EDGE_TRAFFIC → DNS/TLS/URL; STRIPE_SIDE_DELAY → upstream.",
      "lag = now − created for events still pending after the grace period (Stripe does not expose delivery timestamps via API).",
      "endpoints[] ranks suspects by exclusive pending types, matching pending, and edge error/rejection rate on their path.",
    ],
    next_actions: actions,
    caveats: [
      "pending_webhooks is per event across all endpoints; per-endpoint attribution uses enabled_events, exact only for types a single endpoint subscribes to.",
      "Disabled endpoints receive no attempts, so their events never appear as pending — counted in missed_by_disabled instead.",
      `Timeout threshold is receiver_timeout_ms=${p.receiver_timeout_ms} (configurable); Stripe's exact timeout may differ.`,
      "Edge flags here use absolute thresholds (a receiver can fail for the whole window, which defeats median baselines).",
      "Connect endpoints: run with the connected account context (Stripe-Account).",
    ],
  };
}
