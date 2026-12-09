import type { Confidence, DataGap } from "@hugr-datadog/shared/incident";
import { duration, mdTable, money, pct, sampleScore, scoreConfidence, when } from "@hugr-datadog/shared/incident";
import type { WebhookDeliveryLagVsEdgeParams } from "./schema.js";
import type { WebhookLagResult } from "./types.js";

type Partial = Omit<WebhookLagResult, "decision" | "recurrence" | "confidence">;

export function decisionSentence(r: Partial, p: WebhookDeliveryLagVsEdgeParams): string {
  const d = r.delivery;
  const ep = r.endpoints[0];
  const target = ep ? `${ep.host}${ep.path}` : "the webhook endpoint";
  const endSec = Date.parse(r.window.end) / 1000;
  const since = r.onset ? `since ${when(Date.parse(r.onset.at) / 1000, endSec)} ` : "";
  const head =
    r.verdict === "HEALTHY"
      ? `All ${d.events} Stripe events in the last ${p.window_hours}h were delivered (${d.pending} in flight < ${p.pending_grace_minutes}m)`
      : r.verdict === "ENDPOINT_DISABLED" && d.backlog === 0
        ? `${r.missed_by_disabled} of ${d.events} Stripe events in the last ${p.window_hours}h were never delivered to ${target}`
        : `${d.backlog} of ${d.events} Stripe events (${pct(d.pending_share)}) in the last ${p.window_hours}h are still undelivered (p95 lag ${d.lag_p95_sec === null ? "n/a" : duration(d.lag_p95_sec)}, ${d.expiring_soon} exhaust retries within ${p.expiring_within_hours}h)`;
  const e = r.edge;
  const statusTxt = e?.status_mix.map(([s, n]) => `${s}×${n}`).join(", ") ?? "";
  const lag = r.onset?.lead_lag_vs_edge_sec;
  const lagTxt = lag === null || lag === undefined ? "" : `, backlog started ${duration(lag)} ${lag >= 0 ? "after" : "before"} edge errors`;
  const why: Record<WebhookLagResult["verdict"], string> = {
    ENDPOINT_DISABLED: `endpoint ${r.endpoints.find((x) => x.status === "disabled")?.id ?? ""} is DISABLED, so ${r.missed_by_disabled} events in the window were never sent to it`,
    RECEIVER_REJECTING_WAF: `${since}Cloudflare answers ${target} with 403/429 (rejection share ${pct(e?.rejection_share ?? 0)}: WAF/bot rule blocking Stripe${lagTxt})`,
    RECEIVER_REJECTING_SIGNATURE: `${since}${target} rejects deliveries with 4xx (${statusTxt}; rejection share ${pct(e?.rejection_share ?? 0)}) — signature verification failing, likely a rotated signing secret${lagTxt}`,
    RECEIVER_5XX: `${since}${target} returns 5xx (${statusTxt || "app errors in Datadog"}; overlap ${pct(r.join.combined?.overlap_share ?? 0)}, lift ${r.join.combined?.lift ?? 0}${lagTxt})`,
    RECEIVER_TIMEOUT: `${since}${target} is too slow: origin up to ${e?.max_origin_ms ?? 0}ms vs ${p.receiver_timeout_ms}ms limit in ${e?.timeout_buckets ?? 0} buckets (${statusTxt})${lagTxt}`,
    NO_EDGE_TRAFFIC: `almost no requests reach ${target} at the edge (${e?.requests ?? 0} in window) — Stripe cannot connect (DNS/TLS/URL)`,
    STRIPE_SIDE_DELAY: `the edge looks healthy (${e?.requests ?? 0} requests, ${statusTxt || "no errors"}) — delay is on Stripe's side or before the edge; check status.stripe.com`,
    BACKLOG_CAUSE_UNKNOWN: `cause unknown: no edge data (${r.data_gaps.map((g) => `${g.source} ${g.reason}`).join(", ") || "no signal"})`,
    HEALTHY: "no backlog",
  };
  const impact =
    r.verdict === "HEALTHY" || r.impact.financial_events_pending === 0
      ? ""
      : `; ${money(r.impact.money_in_pending, r.impact.currency)} in ${r.impact.financial_events_pending} pending payment/invoice events (${r.impact.customers_affected} customers) not yet fulfilled`;
  return `${head}; ${why[r.verdict]}${impact}.`;
}

export function buildConfidence(r: Partial, gaps: DataGap[]): Confidence {
  const strength = r.join.combined?.strength ?? 0;
  const receiverVerdict = r.verdict.startsWith("RECEIVER_");
  const statusClarity = r.edge ? Math.max(r.edge.rejection_share, r.edge.timeout_buckets > 0 ? 1 : 0, strength) : 0;
  return scoreConfidence(
    [
      { name: "sample_size", weight: 0.2, score: sampleScore(r.delivery.events, 30), reason: `${r.delivery.events} events inspected` },
      {
        name: "edge_evidence",
        weight: 0.35,
        score: r.verdict === "ENDPOINT_DISABLED" || r.verdict === "HEALTHY" ? 1 : !r.edge ? 0 : receiverVerdict ? statusClarity : 1 - strength,
        reason: r.edge ? `status mix ${r.edge.status_mix.map(([s, n]) => `${s}×${n}`).join(", ")}; join strength ${strength}` : "no edge data",
      },
      {
        name: "attribution",
        weight: 0.25,
        score: r.endpoints.length <= 1 ? 1 : Math.min(1, (r.endpoints[0]?.suspect_score ?? 0) - (r.endpoints[1]?.suspect_score ?? 0) + 0.5),
        reason: `${r.endpoints.length} endpoint(s); top suspect ${r.endpoints[0]?.id ?? "-"} (${r.endpoints[0]?.suspect_score ?? 0})`,
      },
      { name: "completeness", weight: 0.2, score: r.truncated_sources.includes("undelivered") ? 0.4 : r.truncated_sources.length ? 0.7 : 1, reason: r.truncated_sources.length ? `truncated: ${r.truncated_sources.join(",")}` : "all pages read" },
    ],
    gaps,
  );
}

export function renderContent(r: WebhookLagResult): string {
  const d = r.delivery;
  return [
    `## ${r.verdict} — confidence ${r.confidence.score} (${r.confidence.level})`,
    `**${r.decision}**`,
    "",
    `**Onset:** ${r.onset ? `${r.onset.at} (${pct(r.onset.pending_share)} of bucket pending); edge onset ${r.join.infra_onset?.at ?? "n/a"}; lead/lag ${r.onset.lead_lag_vs_edge_sec ?? "n/a"}s` : "no delivery-failure onset"}`,
    `**Join:** ${r.join.available ? `overlap ${pct(r.join.combined?.overlap_share ?? 0)}, lift ${r.join.combined?.lift}, r=${r.join.combined?.pearson_r}` : "unavailable"} · **Lag:** p50 ${d.lag_p50_sec ?? "-"}s, p95 ${d.lag_p95_sec ?? "-"}s, max ${d.lag_max_sec ?? "-"}s`,
    `**Memory:** ${r.fingerprint.id}${r.recurrence.seen_before ? ` — RECURRENCE #${r.recurrence.occurrences}` : ""}`,
    r.degraded ? `**Degraded:** ${r.data_gaps.map((g) => `${g.source} (${g.reason})`).join(", ")}` : "",
    "",
    "### Endpoints (most suspect first)",
    mdTable(
      ["endpoint", "status", "url", "pending match", "exclusive", "edge req", "5xx rate", "4xx rate", "suspect"],
      r.endpoints.map((e) => [e.id, e.status, e.url, e.pending_matching, e.exclusive_pending, e.edge?.requests ?? "-", e.edge ? pct(e.edge.error_rate, 1) : "-", e.edge ? pct(e.edge.rejection_rate, 1) : "-", e.suspect_score]),
    ),
    "",
    "### Pending by type",
    mdTable(["type", "pending"], d.pending_by_type),
  ]
    .filter((l) => l !== "")
    .join("\n");
}
