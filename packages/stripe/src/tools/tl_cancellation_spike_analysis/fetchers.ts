// Parallel source plan for the cancellation spike tool.
import type { InfraSignal } from "@hugr-datadog/shared/incident";
import type { StripeCharge, StripeEvent, StripeInvoice, StripeSubscription, ListResult } from "../../incident/types.js";
import { appSource, edgeSource } from "@hugr-datadog/shared/incident";
import type { SourceSpec } from "@hugr-datadog/shared/incident";
import type { StripeToolContext } from "../../incident/context.js";
import type { ResolvedWindows } from "../../incident/inputs.js";
import type { CancellationSpikeAnalysisParams } from "./schema.js";

/** Dunning lookback for failure history of subscriptions canceled in-window (Stripe events retention is 30d). */
export const DUNNING_LOOKBACK_SEC = 14 * 86400;

export function sourcePlan(p: CancellationSpikeAnalysisParams, ctx: StripeToolContext, rw: ResolvedWindows) {
  const stripe = ctx.clients.stripe;
  const { window: w, baseline: b, bucketSec } = rw;
  const failStart = Math.max(w.start - DUNNING_LOOKBACK_SEC, Math.floor(ctx.now() / 1000) - 30 * 86400);
  return {
    cancellations: {
      required: true,
      impact: "no cancellations => no verdict",
      run: stripe ? () => stripe.listEvents<StripeSubscription>(["customer.subscription.deleted"], w.start, w.end, p.max_pages) : null,
    } satisfies SourceSpec<ListResult<StripeEvent<StripeSubscription>>>,
    baseline: {
      required: false,
      impact: "onset uses in-window robust baseline; no rate ratio vs normal",
      run: stripe ? () => stripe.listEvents<StripeSubscription>(["customer.subscription.deleted"], b.start, b.end, p.max_pages) : null,
    } satisfies SourceSpec<ListResult<StripeEvent<StripeSubscription>>>,
    invoice_failures: {
      required: false,
      impact: "no dunning history: involuntary cause and at-risk MRR unknown",
      run: stripe ? () => stripe.listEvents<StripeInvoice>(["invoice.payment_failed"], failStart, w.end, p.max_pages) : null,
    } satisfies SourceSpec<ListResult<StripeEvent<StripeInvoice>>>,
    charge_failures: {
      required: false,
      impact: "no decline codes: cannot split funds vs card vs transient",
      run: stripe ? () => stripe.listEvents<StripeCharge>(["charge.failed"], failStart, w.end, p.max_pages) : null,
    } satisfies SourceSpec<ListResult<StripeEvent<StripeCharge>>>,
    cloudflare: edgeSource(
      ctx.clients.cloudflare,
      { zoneTag: p.cf_zone_tag, paths: p.cf_paths, hosts: p.cf_hosts, minErrRate: p.edge_min_error_rate, minErrors: p.edge_min_errors },
      w,
      bucketSec,
      "no edge 5xx join on billing paths; infra-linked share is Datadog-only or unknown",
    ) satisfies SourceSpec<InfraSignal>,
    datadog: appSource(
      ctx.clients.datadog,
      { metricQuery: p.dd_metric_query, logQuery: p.dd_log_query },
      w,
      bucketSec,
      "no app/APM error join for billing services",
    ) satisfies SourceSpec<InfraSignal>,
  };
}

/** Subscription id from an invoice (pre- and post-2025 API shapes). */
export function invoiceSubscription(inv: StripeInvoice & { parent?: { subscription_details?: { subscription?: string | null } | null } | null }): string | null {
  return inv.subscription ?? inv.parent?.subscription_details?.subscription ?? null;
}
