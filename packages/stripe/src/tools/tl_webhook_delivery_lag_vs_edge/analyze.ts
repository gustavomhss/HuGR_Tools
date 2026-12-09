// Webhook backlog, edge signal, endpoint attribution and verdict.
import type { EdgeTimeline, InfraSignal } from "@hugr-datadog/shared/incident";
import type { StripeEvent, StripeWebhookEndpoint } from "../../incident/types.js";
import { normalizePath } from "@hugr-datadog/shared/incident";
import { flaggedRanges, iso, round, safeDiv, sum, topN } from "@hugr-datadog/shared/incident";
import type { WebhookDeliveryLagVsEdgeParams } from "./schema.js";
import type { EndpointHealth, Verdict, WebhookLagResult } from "./types.js";

export function parseEndpoint(e: StripeWebhookEndpoint): { host: string; path: string } {
  try {
    const u = new URL(e.url);
    return { host: u.host, path: normalizePath(u.pathname || "/") };
  } catch {
    return { host: "", path: "/" };
  }
}

export const subscribes = (e: StripeWebhookEndpoint, type: string): boolean => e.enabled_events.includes("*") || e.enabled_events.includes(type);

export function percentile(xs: number[], q: number): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * (s.length - 1) + 0.5))] ?? null;
}

/** Webhook edge signal: absolute thresholds (failures often span the whole window, so no median baseline). */
export function webhookEdgeSignal(t: EdgeTimeline, p: WebhookDeliveryLagVsEdgeParams): InfraSignal {
  const values = t.err5xx.map((e, i) => e + (t.err4xx[i] ?? 0));
  const flagged = values.map((v, i) => {
    const req = t.requests[i] ?? 0;
    const errFlag = v >= p.edge_min_errors && safeDiv(v, req) >= p.edge_min_error_rate;
    const slow = req > 0 && (t.originMs[i] ?? 0) >= 0.8 * p.receiver_timeout_ms;
    return errFlag || slow;
  });
  const first = flagged.indexOf(true);
  let peak = 0;
  values.forEach((v, i) => {
    if (v > (values[peak] ?? 0)) peak = i;
  });
  return {
    source: "cloudflare",
    label: "edge errors/timeouts on webhook path",
    bucketSec: t.bucketSec,
    starts: t.starts,
    values,
    flagged,
    episodes: flaggedRanges(flagged, t.starts, t.bucketSec),
    onsetTs: first >= 0 ? (t.starts[first] ?? null) : null,
    peak: { ts: t.starts[peak] ?? 0, value: values[peak] ?? 0 },
    total: sum(values),
    edge: t,
  };
}

/** Delivery-failure onset: first bucket where ≥50% of events are still pending (and ≥2 pending). */
export function deliveryOnset(pending: number[], total: number[], starts: number[]): { ts: number; value: number; share: number } | null {
  for (let i = 0; i < pending.length; i++) {
    const pc = pending[i] ?? 0;
    const share = safeDiv(pc, total[i] ?? 0);
    if (pc >= 2 && share >= 0.5) return { ts: starts[i] ?? 0, value: pc, share: round(share, 2) };
  }
  return null;
}

const FINANCIAL: Record<string, (o: Record<string, unknown>) => number> = {
  "payment_intent.succeeded": (o) => Number(o.amount_received ?? o.amount ?? 0),
  "charge.succeeded": (o) => Number(o.amount ?? 0),
  "invoice.paid": (o) => Number(o.amount_paid ?? 0),
  "invoice.payment_succeeded": (o) => Number(o.amount_paid ?? 0),
  "checkout.session.completed": (o) => Number(o.amount_total ?? 0),
};

export function moneyInPending(events: StripeEvent[]): { money: number; currency: string; financial: number; customers: number } {
  const byCur: Record<string, number> = {};
  let financial = 0;
  const customers = new Set<string>();
  for (const e of events) {
    const o = e.data.object as Record<string, unknown>;
    if (typeof o.customer === "string") customers.add(o.customer);
    const f = FINANCIAL[e.type];
    if (!f) continue;
    financial++;
    const cur = String(o.currency ?? "usd");
    byCur[cur] = (byCur[cur] ?? 0) + f(o);
  }
  const [currency, money] = topN(byCur, 1)[0] ?? ["usd", 0];
  return { money, currency, financial, customers: customers.size };
}

export function endpointHealth(endpoints: StripeWebhookEndpoint[], backlog: StripeEvent[], edge: EdgeTimeline | undefined): EndpointHealth[] {
  const enabled = endpoints.filter((e) => e.status === "enabled");
  return endpoints
    .map((e) => {
      const { host, path } = parseEndpoint(e);
      const matching = backlog.filter((ev) => subscribes(e, ev.type));
      const exclusive = matching.filter((ev) => enabled.filter((x) => subscribes(x, ev.type)).length === 1 && e.status === "enabled").length;
      const bp = edge ? Object.entries(edge.byPath).filter(([k]) => k === path || k.startsWith(path)).map(([, v]) => v) : [];
      const req = bp.reduce((a, v) => a + v.requests, 0);
      const e5 = bp.reduce((a, v) => a + v.err5xx, 0);
      const e4 = bp.reduce((a, v) => a + v.err4xx, 0);
      const er = edge ? { requests: req, err5xx: e5, err4xx: e4, error_rate: round(safeDiv(e5, req), 3), rejection_rate: round(safeDiv(e4, req), 3) } : null;
      const score =
        0.4 * safeDiv(exclusive, backlog.length) + 0.3 * safeDiv(matching.length, backlog.length) + 0.3 * Math.max(er?.error_rate ?? 0, er?.rejection_rate ?? 0) + (e.status === "disabled" ? 0.3 : 0);
      return { id: e.id, url: e.url, status: e.status, host, path, pending_matching: matching.length, exclusive_pending: exclusive, edge: er, suspect_score: round(Math.min(1, score), 3) };
    })
    .sort((a, b) => b.suspect_score - a.suspect_score);
}

export interface VerdictInput {
  backlog: number;
  events: number;
  missedByDisabled: number;
  edge: WebhookLagResult["edge"];
  edgeAvailable: boolean;
  appFlagged: boolean;
  edge5xxFlagged: boolean;
}

export function decide(v: VerdictInput): Verdict {
  if (v.missedByDisabled > 0) return "ENDPOINT_DISABLED";
  if (v.backlog === 0) return "HEALTHY";
  if (v.edgeAvailable && v.edge) {
    if (v.edge.requests < Math.max(1, v.backlog * 0.1)) return "NO_EDGE_TRAFFIC";
    const top4 = v.edge.status_mix.find(([s]) => s.startsWith("4"));
    if (v.edge.rejection_share >= 0.3) return top4?.[0] === "403" || top4?.[0] === "429" ? "RECEIVER_REJECTING_WAF" : "RECEIVER_REJECTING_SIGNATURE";
    const n524 = v.edge.status_mix.find(([s]) => s === "524")?.[1] ?? 0;
    const n5 = v.edge.status_mix.filter(([s]) => s.startsWith("5")).reduce((a, [, n]) => a + n, 0);
    if (v.edge.timeout_buckets > 0 || (n5 > 0 && n524 / n5 >= 0.5)) return "RECEIVER_TIMEOUT";
    if (v.edge5xxFlagged) return "RECEIVER_5XX";
    return v.appFlagged ? "RECEIVER_5XX" : "STRIPE_SIDE_DELAY";
  }
  return v.appFlagged ? "RECEIVER_5XX" : "BACKLOG_CAUSE_UNKNOWN";
}

export function edgeSummary(t: EdgeTimeline, p: WebhookDeliveryLagVsEdgeParams): NonNullable<WebhookLagResult["edge"]> {
  const req = sum(t.requests);
  return {
    status_mix: topN(t.byStatus, 5),
    rejection_share: round(safeDiv(sum(t.err4xx), req), 3),
    timeout_buckets: t.originMs.filter((m, i) => (t.requests[i] ?? 0) > 0 && m >= 0.8 * p.receiver_timeout_ms).length,
    max_origin_ms: Math.round(Math.max(0, ...t.originMs)),
    requests: req,
  };
}

export const isoOrEmpty = (t: number): string => iso(t) ?? "";
