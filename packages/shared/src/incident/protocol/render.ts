// Shared markdown for the incident protocol: Decision → Onset → Join → Memory → Impact → Degraded.

import type { JoinReport } from "./correlate.js";
import type { ImpactEstimate } from "./impact.js";
import { formatCount, formatUsd } from "./impact.js";
import type { MemoryResult } from "./fingerprint.js";
import type { SignalOutcome } from "./degraded.js";

export interface IncidentVerdict {
  /** One sentence, concrete numbers, readable at 3am. */
  decision: string;
  /** Specific, falsifiable hypothesis. */
  hypothesis: string;
  verdict_code: string;
  confidence: number;
  confidence_base: number;
  onset: { started_at: string | null; vs_reference_minutes: number | null; reference: string; first_mover: string | null };
  join: JoinReport;
  memory: MemoryResult;
  impact: ImpactEstimate;
  degraded: SignalOutcome[];
}

const pct = (x: number): string => `${(x * 100).toFixed(1)}%`;

/** 2026-12-08T14:05:00.000Z → 2026-12-08 14:05Z (UTC, minute precision). */
export function shortIso(isoOrMs: string | number | null | undefined): string {
  if (isoOrMs === null || isoOrMs === undefined) return "n/a";
  const t = typeof isoOrMs === "number" ? isoOrMs : Date.parse(isoOrMs);
  if (!Number.isFinite(t)) return String(isoOrMs);
  return new Date(t).toISOString().slice(0, 16).replace("T", " ") + "Z";
}

/**
 * Render the protocol sections for a verdict.
 * @param v the computed verdict
 * @returns markdown, decision first so token-budget trimming never drops it
 */
export function renderVerdict(v: IncidentVerdict): string {
  const out: string[] = [];
  out.push("## Decision");
  out.push(`**${v.decision}**`);
  out.push(`Hypothesis: ${v.hypothesis}`);
  out.push(`Verdict: ${v.verdict_code} | Confidence: ${v.confidence.toFixed(2)} (evidence ${v.confidence_base.toFixed(2)} − degraded ${(v.confidence_base - v.confidence).toFixed(2)})`);

  out.push("", "## Onset");
  if (v.onset.started_at) {
    const rel = v.onset.vs_reference_minutes;
    out.push(`Started: ${shortIso(v.onset.started_at)}${v.onset.first_mover ? ` (first mover: ${v.onset.first_mover})` : ""}${rel !== null ? ` — ${Math.abs(rel)} min ${rel >= 0 ? "before" : "after"} ${v.onset.reference}` : ""}`);
  } else {
    out.push(`Started: not detected beyond baseline (reference: ${v.onset.reference})`);
  }
  for (const o of v.join.onsets) {
    const d = o.onset;
    out.push(`- ${o.name}: ${d.detected ? `onset ${shortIso(d.onset_at)}` : "no onset"} | baseline ${d.baseline_mean ?? "n/a"} → peak ${d.peak_value ?? "n/a"}${d.delta_pct !== null ? ` (${d.delta_pct >= 0 ? "+" : ""}${Math.round(d.delta_pct * 100)}%)` : ""} [${d.method}]`);
  }

  out.push("", "## Join");
  out.push(`Locus: ${v.join.locus.toUpperCase()}`);
  for (const e of v.join.locus_evidence) out.push(`- ${e}`);
  for (const l of v.join.lead_lag) out.push(`- ${l.leader} moved ${l.lag_minutes} min before ${l.follower} (co-movement r=${l.r})`);
  if (v.join.edge) {
    const e = v.join.edge;
    out.push(`- Cloudflare: ${formatCount(e.incident_5xx)} 5xx / ${formatCount(e.incident_requests)} req (${pct(e.incident_5xx_rate)}), ~${e.failing_requests_per_minute}/min; top colo ${e.top_colo ?? "?"}, country ${e.top_country ?? "?"}, path ${e.top_path ?? "?"}`);
  }

  out.push("", "## Memory");
  if (v.memory.matches.length === 0) {
    out.push(`New fingerprint ${v.memory.fingerprint ?? "n/a"} (store: ${v.memory.store}) — no similar past incident.`);
  } else {
    out.push(`Fingerprint ${v.memory.fingerprint} (store: ${v.memory.store}) — seen before:`);
    for (const m of v.memory.matches) {
      out.push(`- ${Math.round(m.similarity * 100)}% match${m.exact ? " (exact)" : ""}, ${m.occurrences}× last ${shortIso(m.last_seen)}: ${m.verdict}${m.resolution ? ` → fixed by: ${m.resolution}` : ""}`);
    }
  }

  out.push("", "## Impact");
  const i = v.impact;
  out.push(`${i.severity} | ~${formatUsd(i.usd_estimate)} so far${i.usd_per_hour_if_sustained !== null ? `, ~${formatUsd(i.usd_per_hour_if_sustained)}/h if sustained` : ""} | requests ${i.affected_requests ?? "n/a"} | users ${i.affected_users ?? "n/a"} | duration ${i.duration_minutes ?? "n/a"} min`);
  for (const a of i.assumptions) out.push(`- ${a}`);

  out.push("", "## Degraded");
  const down = v.degraded.filter((d) => d.status !== "ok");
  if (down.length === 0) out.push("All signals available — no confidence penalty.");
  for (const d of down) out.push(`- ${d.signal} (${d.provider}) ${d.status}: ${d.reason ?? ""} → −${d.penalty.toFixed(2)} confidence. Fallback: ${d.fallback}`);
  return out.join("\n");
}

/** One-line join phrase for decision sentences, e.g. "Cloudflare 5xx 4.2% (12.4k req), Datadog errors 3.1%". */
export function joinPhrase(j: JoinReport): string {
  const parts: string[] = [];
  if (j.edge) parts.push(`Cloudflare 5xx ${pct(j.edge.incident_5xx_rate)} (${formatCount(j.edge.incident_5xx)} req)`);
  if (j.apm) parts.push(`Datadog errors ${pct(j.apm.incident_error_rate)} (${formatCount(j.apm.incident_errors)})`);
  return parts.length ? parts.join(", ") : "no cross-system signal";
}

/**
 * Insert the verdict right after the tool's headline (first paragraph), so the
 * existing context line stays first and the decision is the next thing read.
 * @param content trimmed tool content
 * @param verdictMd rendered verdict
 */
export function injectVerdict(content: string, verdictMd: string): string {
  const i = content.indexOf("\n\n");
  if (i < 0) return `${content}\n\n${verdictMd}`;
  return `${content.slice(0, i)}\n\n${verdictMd}${content.slice(i)}`;
}
