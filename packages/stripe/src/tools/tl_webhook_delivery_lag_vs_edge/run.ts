// stripe_webhook_delivery_lag_vs_edge — Stripe delivery backlog × edge/app responses on the receiver.
import type { EdgeTimeline, InfraSignal } from "@hugr-datadog/shared/incident";
import type { ListResult, StripeEvent, StripeWebhookEndpoint } from "../../incident/types.js";
import { appSource } from "@hugr-datadog/shared/incident";
import type { SourceSpec, IncidentResult } from "@hugr-datadog/shared/incident";
import { bucketize, bucketStarts, buildFingerprint, hourBand, iso, mixSignature, recallAndRemember, round, runSources, safeDiv, topN, ToolExecutionError, withSkill } from "@hugr-datadog/shared/incident";
import type { StripeToolContext } from "../../incident/context.js";
import { joinInfra } from "../../incident/infra.js";
import { resolveWindows } from "../../incident/inputs.js";
import { decide, deliveryOnset, edgeSummary, endpointHealth, moneyInPending, parseEndpoint, percentile, subscribes, webhookEdgeSignal } from "./analyze.js";
import { meta } from "./meta.js";
import { buildConfidence, decisionSentence, renderContent } from "./render.js";
import type { WebhookDeliveryLagVsEdgeParams } from "./schema.js";
import { buildSkill } from "./skill.js";
import type { WebhookLagResult } from "./types.js";

export async function runWebhookDeliveryLagVsEdge(p: WebhookDeliveryLagVsEdgeParams, ctx: StripeToolContext): Promise<IncidentResult> {
  const stripe = ctx.clients.stripe;
  if (!stripe) throw new ToolExecutionError("missing_credentials", "Stripe client not configured.", "Set STRIPE_API_KEY (read: events, webhook_endpoints).");
  const { window: w, bucketSec } = resolveWindows(p, ctx.now());
  const nowSec = Math.floor(ctx.now() / 1000);

  // Phase 1 (parallel): endpoints + events + undelivered events.
  const s1 = await runSources({
    endpoints: {
      required: true,
      impact: "no endpoints => cannot attribute",
      run: () => stripe.list<StripeWebhookEndpoint>("/v1/webhook_endpoints", {}, 2),
    } satisfies SourceSpec<ListResult<StripeWebhookEndpoint>>,
    events: {
      required: true,
      impact: "no events => no backlog",
      run: () => stripe.list<StripeEvent>("/v1/events", { "created[gte]": w.start, "created[lt]": w.end }, p.max_pages),
    } satisfies SourceSpec<ListResult<StripeEvent>>,
    undelivered: {
      required: false,
      impact: "backlog limited to the pages of the full event list read",
      run: () => stripe.list<StripeEvent>("/v1/events", { "created[gte]": w.start, "created[lt]": w.end, delivery_success: false }, p.max_pages),
    } satisfies SourceSpec<ListResult<StripeEvent>>,
  });
  if (s1.fatal) throw new ToolExecutionError("required_source_failed", `Stripe ${s1.fatal.source} unavailable: ${s1.fatal.detail}`, "Check key scope (events:read, webhook_endpoints:read).");
  const allEndpoints = s1.values.endpoints?.data ?? [];
  const endpoints = p.endpoint_id ? allEndpoints.filter((e) => e.id === p.endpoint_id) : allEndpoints;
  if (p.endpoint_id && endpoints.length === 0) throw new ToolExecutionError("not_found", `Webhook endpoint ${p.endpoint_id} not found.`, "List endpoints with GET /v1/webhook_endpoints.");

  // Merge events with the undelivered list (complete backlog even when the main list is truncated).
  const byId = new Map<string, StripeEvent>();
  for (const e of [...(s1.values.events?.data ?? []), ...(s1.values.undelivered?.data ?? [])]) byId.set(e.id, e);
  const events = [...byId.values()].filter((e) => endpoints.some((ep) => subscribes(ep, e.type)));
  const graceSec = p.pending_grace_minutes * 60;
  const backlog = events.filter((e) => e.pending_webhooks > 0 && nowSec - e.created > graceSec);
  const inflight = events.filter((e) => e.pending_webhooks > 0 && nowSec - e.created <= graceSec);

  // Phase 2 (parallel): edge on webhook host/path + app errors.
  const parsed = endpoints.filter((e) => e.status === "enabled").map(parseEndpoint);
  const paths = p.cf_paths ?? [...new Set(parsed.map((x) => x.path))];
  const hosts = [...new Set(parsed.map((x) => x.host).filter(Boolean))];
  const cf = ctx.clients.cloudflare;
  const s2 = await runSources({
    cloudflare: {
      required: false,
      impact: "cannot see what the receiver answered Stripe (status/latency); cause is inferred only",
      run: cf && p.cf_zone_tag && paths.length ? () => cf.edgeTimeline({ zoneTag: p.cf_zone_tag ?? "", window: w, paths, hosts }, bucketSec) : null,
    } satisfies SourceSpec<EdgeTimeline>,
    datadog: appSource(ctx.clients.datadog, { metricQuery: p.dd_metric_query, logQuery: p.dd_log_query }, w, bucketSec, "no handler-side error join") satisfies SourceSpec<InfraSignal>,
  });
  const edgeT = s2.values.cloudflare;
  const edgeSig = edgeT ? webhookEdgeSignal(edgeT, p) : undefined;
  const starts = bucketStarts(w, bucketSec);
  const pendingSeries = bucketize(backlog, (e) => e.created, w, bucketSec);
  const totalSeries = bucketize(events, (e) => e.created, w, bucketSec);
  const join = joinInfra(pendingSeries, [edgeSig, s2.values.datadog], starts, bucketSec, p.tolerance_buckets);
  const dOnset = deliveryOnset(pendingSeries, totalSeries, starts);

  const ages = backlog.map((e) => nowSec - e.created);
  const horizon = p.retry_horizon_hours * 3600;
  const expiring = backlog.filter((e) => nowSec - e.created >= horizon - p.expiring_within_hours * 3600);
  const typeMix: Record<string, number> = {};
  for (const e of backlog) typeMix[e.type] = (typeMix[e.type] ?? 0) + 1;
  const disabled = endpoints.filter((e) => e.status === "disabled");
  // Stripe does not attempt disabled endpoints, so their events never show as pending: count them separately.
  const missedByDisabled = events.filter((e) => disabled.some((d) => subscribes(d, e.type))).length;
  const edge = edgeT ? edgeSummary(edgeT, p) : null;
  const verdict = decide({
    backlog: backlog.length,
    events: events.length,
    missedByDisabled,
    edge,
    edgeAvailable: edgeT !== undefined,
    appFlagged: (s2.values.datadog?.flagged ?? []).some(Boolean),
    edge5xxFlagged: (edgeSig?.flagged ?? []).some(Boolean),
  });
  const m = moneyInPending(backlog);
  const truncated = (["events", "undelivered"] as const).filter((k) => s1.values[k]?.truncated);
  const gaps = [...s1.gaps, ...s2.gaps];
  const health = endpointHealth(endpoints, backlog, edgeT);
  const fingerprint = buildFingerprint("webhook", {
    verdict,
    endpoint: health[0]?.host ?? "none",
    status_mix: (edge?.status_mix ?? []).map(([s]) => s).slice(0, 3),
    pending_types: mixSignature(typeMix, 3, 0.2),
    onset_band: hourBand(dOnset?.ts),
  });

  const partial: Omit<WebhookLagResult, "decision" | "recurrence" | "confidence"> = {
    tool: "stripe_webhook_delivery_lag_vs_edge",
    verdict,
    window: { start: iso(w.start) ?? "", end: iso(w.end) ?? "", bucket_minutes: p.bucket_minutes },
    delivery: {
      events: events.length,
      pending: backlog.length + inflight.length,
      pending_share: round(safeDiv(backlog.length, events.length), 3),
      backlog: backlog.length,
      lag_p50_sec: percentile(ages, 0.5),
      lag_p95_sec: percentile(ages, 0.95),
      lag_max_sec: ages.length ? Math.max(...ages) : null,
      expiring_soon: expiring.length,
      pending_by_type: topN(typeMix, 6),
    },
    onset: dOnset ? { at: iso(dOnset.ts) ?? "", pending_share: dOnset.share, value: dOnset.value, lead_lag_vs_edge_sec: join.infra_onset ? dOnset.ts - join.infra_onset.ts : null } : null,
    edge,
    join,
    endpoints: health,
    missed_by_disabled: missedByDisabled,
    impact: { currency: m.currency, money_in_pending: m.money, financial_events_pending: m.financial, customers_affected: m.customers, expiring_event_ids: expiring.map((e) => e.id).slice(0, 100) },
    fingerprint,
    degraded: gaps.some((g) => !g.required),
    data_gaps: gaps,
    truncated_sources: truncated,
  };
  const decision = decisionSentence(partial, p);
  const recurrence = await recallAndRemember(ctx.memory, meta.name, fingerprint.id, decision, ctx.now());
  const confidence = buildConfidence(partial, gaps);
  const result: WebhookLagResult = { ...partial, decision, recurrence, confidence };
  return withSkill({ content: renderContent(result), structured: result }, buildSkill(result, p));
}
