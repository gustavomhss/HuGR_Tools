import type { NextAction, SkillBlock } from "@hugr-datadog/shared/incident";
import { money } from "@hugr-datadog/shared/incident";
import type { OpsChargeRefundResolverParams } from "./schema.js";
import type { ChargeRefundResult } from "./types.js";

export function buildSkill(r: ChargeRefundResult, p: OpsChargeRefundResolverParams): SkillBlock {
  const toRefund = r.clusters.flatMap((c) => c.refund_candidates);
  const path = r.join.per_source.cloudflare?.top_paths?.[0]?.path ?? "the checkout path";
  const n = (pat: string) => r.clusters.filter((c) => c.pattern === pat).length;
  const actions: NextAction[] = [
    {
      when: `open duplicate clusters with refund candidates (now ${toRefund.length} charges, ${money(r.impact.excess_open, r.currency)})`,
      triggered: toRefund.length > 0,
      priority: "P0",
      action: "Refund the listed excess charges (POST /v1/refunds charge=<id> reason=duplicate) and email each customer; this removes the dispute exposure. Keep the FIRST charge of each cluster.",
      params: { refund_charges: toRefund },
    },
    {
      when: `verdict == ORPHANED_CHARGES_FROM_EDGE_FAILURE (orphaned share ${Math.round(r.counts.orphaned_share * 100)}%)`,
      triggered: r.verdict === "ORPHANED_CHARGES_FROM_EDGE_FAILURE",
      priority: "P0",
      action: `Edge/app failures on ${path} hid successful payments from clients. Fix: (1) reuse the same Idempotency-Key / PaymentIntent on client retries; (2) make order creation webhook-driven (payment_intent.succeeded) not response-driven; (3) raise origin timeout above Stripe confirm p99; (4) reconcile orders vs charges for the episode.`,
    },
    {
      when: `paid_no_order > 0 (now ${r.counts.paid_no_order})`,
      triggered: r.counts.paid_no_order > 0,
      priority: "P0",
      action: `Charges without ${p.order_metadata_key ?? "an order id"}: create the missing orders from the PaymentIntent (or refund), then backfill via payment_intent.succeeded webhook replay.`,
      params: { charges: r.paid_no_order.map((x) => x.charge) },
    },
    {
      when: `CLIENT_DOUBLE_SUBMIT clusters >= 2 (now ${n("CLIENT_DOUBLE_SUBMIT")})`,
      triggered: n("CLIENT_DOUBLE_SUBMIT") >= 2,
      priority: "P1",
      action: "Disable the pay button on submit and derive the Idempotency-Key from the cart/order id so a second click returns the first PaymentIntent.",
    },
    {
      when: `RETRY_WITHOUT_IDEMPOTENCY clusters >= 2 (now ${n("RETRY_WITHOUT_IDEMPOTENCY")})`,
      triggered: n("RETRY_WITHOUT_IDEMPOTENCY") >= 2,
      priority: "P1",
      action: "Server retries create new PaymentIntents: persist the PaymentIntent id per order and retry confirm on it instead of creating a new one.",
    },
    {
      when: `failed/stuck refunds (now ${r.refund_issues.length}, ${money(r.impact.refund_issue_amount, r.currency)})`,
      triggered: r.refund_issues.length > 0,
      priority: "P1",
      action: "Work refund_issues[] using each row's fix (out-of-band payout for closed cards, balance top-up for insufficient_funds, ARN for pending).",
      params: { refunds: r.refund_issues.map((i) => i.refund) },
    },
    {
      when: "any cluster DISPUTED",
      triggered: r.clusters.some((c) => c.state === "DISPUTED"),
      priority: "P1",
      action: "Do not refund disputed charges (double refund risk); accept those disputes instead — see stripe_dispute_portfolio_review.",
    },
    {
      when: "degraded (no Cloudflare/Datadog)",
      triggered: r.data_gaps.some((g) => g.source === "cloudflare" || g.source === "datadog"),
      priority: "P2",
      action: "Re-run with cf_zone_tag (checkout paths) and/or dd_metric_query to separate orphaned charges from client double-submits.",
    },
    {
      when: "recurrence.seen_before",
      triggered: r.recurrence.seen_before,
      priority: "P1",
      action: "Same duplicate-charge shape seen before: the idempotency fix did not land or regressed — open a permanent-fix ticket with this fingerprint.",
    },
  ];
  return {
    intent: "Find customers charged more than once (or charged without an order), prove whether an edge/app failure caused it (orphaned_charge), size the money owed, and list exactly which charges/refunds to act on.",
    how_to_read: [
      "decision: customers affected, excess $, share of clusters inside an infra error episode, unrefunded $, failed refunds.",
      "clusters[]: same payer + amount + currency within duplicate_window_sec; pattern explains why; refund_candidates are the exact charge ids to refund.",
      "ORPHANED_CHARGE = a cluster charge happened inside a Cloudflare 5xx / Datadog error episode (± tolerance): Stripe succeeded but the client saw an error.",
      "impact.dispute_exposure = open_excess·P(dispute) + open_clusters·P(dispute)·fee.",
    ],
    next_actions: actions,
    caveats: [
      "Payer identity falls back to card fingerprint/email when no Customer is attached; guest checkouts with neither are invisible.",
      "Legitimate repeat purchases of the same amount look like duplicates unless order_metadata_key is set (then DISTINCT_ORDERS).",
      "Edge baselines are robust (median/MAD) within the window; a window that is mostly outage under-flags.",
      "dispute_probability is a prior; replace it with your own duplicate→dispute rate.",
      "Read-only: the tool never creates refunds.",
    ],
  };
}
