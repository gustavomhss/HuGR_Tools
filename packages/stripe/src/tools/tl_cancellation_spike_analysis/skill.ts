// SKILL block for stripe_cancellation_spike_analysis.
import type { NextAction, SkillBlock } from "@hugr-datadog/shared/incident";
import { money, pct } from "@hugr-datadog/shared/incident";
import type { CancellationSpikeAnalysisParams } from "./schema.js";
import type { CancellationSpikeResult } from "./types.js";

export function buildSkill(r: CancellationSpikeResult, p: CancellationSpikeAnalysisParams): SkillBlock {
  const cur = r.impact.currency;
  const share = (cause: string): number => r.causes.find((c) => c.cause === cause)?.share ?? 0;
  const infraIds = r.top_recoverable.filter((x) => x.infra_linked || x.cause === "transient").map((x) => x.subscription);
  const path = r.join.cancellations.per_source.cloudflare?.top_paths?.[0]?.path;
  const t = p.thresholds;
  const actions: NextAction[] = [
    {
      when: `involuntary_share > ${t.involuntary_share} AND infra_linked_share > ${t.edge_overlap} (now ${pct(r.counts.involuntary_share)} / ${pct(r.counts.infra_linked_share)})`,
      triggered: r.verdict === "INFRA_DRIVEN_INVOLUNTARY_CHURN",
      priority: "P0",
      action: `Treat as an outage-caused churn: (1) fix/confirm recovery of ${path ?? "the billing path"} errors; (2) for the ${infraIds.length} infra/transient-linked subscriptions, re-collect the last invoice (POST /v1/invoices/{id}/pay) or recreate the subscription with the same price and a backdated billing_cycle_anchor; (3) send an apology + 1-click card-confirm link. Prioritize by MRR (top_recoverable).`,
      params: { subscriptions: infraIds, invoices: r.top_recoverable.filter((x) => x.infra_linked).map((x) => x.last_invoice).filter(Boolean) },
    },
    {
      when: `funds cause share >= 50% (now ${pct(share("funds"))})`,
      triggered: share("funds") >= 0.5,
      priority: "P1",
      action: "Not infra. Extend dunning: enable Smart Retries with a longer schedule (retry around payday: 1st/15th), send dunning emails with the hosted invoice link, offer a downgrade/pause instead of cancel.",
    },
    {
      when: `card_data cause share >= 30% (now ${pct(share("card_data"))})`,
      triggered: share("card_data") >= 0.3,
      priority: "P1",
      action: "Send card-update requests (Customer Portal / hosted invoice link), confirm Card Account Updater is active, and reactivate after update.",
    },
    {
      when: `authentication cause share >= 20% (now ${pct(share("authentication"))})`,
      triggered: share("authentication") >= 0.2,
      priority: "P1",
      action: "Enable 'Send a Stripe-hosted link for customers to confirm their payments when required' (SCA/3DS) in Billing settings; re-run collection after confirmation.",
    },
    {
      when: `issuer_hard cause share >= 30% (now ${pct(share("issuer_hard"))}) AND onset present`,
      triggered: share("issuer_hard") >= 0.3 && r.onset !== null,
      priority: "P1",
      action: "Sudden do_not_honor/generic_decline wave: check Stripe status + acquirer, compare card brand/BIN mix of failed charges, review recent Radar rule changes (stripe_payment_decline_triage).",
    },
    {
      when: "verdict == VOLUNTARY_CHURN_SPIKE",
      triggered: r.verdict === "VOLUNTARY_CHURN_SPIKE",
      priority: "P1",
      action: `Product/pricing issue, not infra. Top feedback: ${r.voluntary_feedback.map(([k, n]) => `${k}×${n}`).join(", ") || "none"}. Check recent price changes/launches at onset; trigger retention offers.`,
    },
    {
      when: `at_risk_invoices > 0 (now ${r.impact.at_risk_invoices}, ${money(r.impact.at_risk_mrr, cur)})`,
      triggered: r.impact.at_risk_invoices > 0,
      priority: r.verdict === "INFRA_DRIVEN_INVOLUNTARY_CHURN" ? "P0" : "P2",
      action: "Retries are still scheduled for these invoices — do NOT cancel. If infra is fixed, trigger an immediate retry instead of waiting for the schedule.",
    },
    {
      when: "degraded (cloudflare or datadog missing)",
      triggered: r.data_gaps.some((g) => g.source === "cloudflare" || g.source === "datadog"),
      priority: "P2",
      action: "Re-run with cf_zone_tag and dd_metric_query/dd_log_query to confirm or rule out infra; until then the infra-linked share is a lower bound.",
    },
    {
      when: "recurrence.seen_before",
      triggered: r.recurrence.seen_before,
      priority: "P1",
      action: `${r.recurrence.seen_before ? `Same churn shape seen ${r.recurrence.occurrences - 1} time(s) before (last ${r.recurrence.last_seen}).` : "If this shape recurs:"} Look for a schedule (cron, batch billing run at the same hour) and open a permanent-fix ticket.`,
    },
    {
      when: "truncated_sources not empty",
      triggered: r.truncated_sources.length > 0,
      priority: "P2",
      action: "Lists were truncated — raise max_pages or narrow window_hours; counts and MRR are lower bounds.",
    },
  ];
  return {
    intent: "Explain a subscription cancellation spike: how much is involuntary (payment failure), whether it was caused by edge/app failures on billing paths, what it cost in MRR, and how much can be recovered.",
    how_to_read: [
      "decision = one sentence: involuntary share, infra-linked share with episode time range, MRR lost/recoverable/at risk.",
      "verdict: INFRA_DRIVEN_* means fix infra + recover; PAYMENT_DRIVEN_* means dunning/card work; VOLUNTARY_* means product/pricing.",
      "onset.lead_lag_vs_infra_sec > 0 means churn started AFTER infra errors (consistent with causation); < 0 argues against.",
      "join.cancellations.combined.lift > 1.5 with overlap_share > 0.6 means churn concentrates in infra error buckets.",
      "impact amounts are minor units of impact.currency, normalized to monthly (year/12, week×52/12, × quantity, after coupons).",
      "fingerprint.id is stable across runs for the same failure shape; recurrence tells you if it happened before.",
    ],
    next_actions: actions,
    caveats: [
      "Involuntary = cancellation_details.reason == payment_failed; subscriptions canceled via API without a reason are 'unknown'.",
      "Recovery uses priors per decline class (transient 0.7, infra 0.6, auth 0.5, card 0.45, funds 0.3, unknown 0.25, issuer_hard 0.15) — replace with your own recovery history.",
      "Decline codes are matched by customer within ±15 min of invoice.payment_failed (works for pre- and post-2025 API shapes).",
      "Edge/app baselines are robust (median/MAD) within the window; an outage covering >50% of the window will be under-flagged.",
      "No FX conversion: other currencies are listed separately in impact.other_currencies.",
      "Stripe events are retained 30 days; dunning history older than that is invisible.",
    ],
  };
}
