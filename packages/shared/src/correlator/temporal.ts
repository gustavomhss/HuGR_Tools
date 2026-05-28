// SS-013: Temporal correlator — ±5min window
// Used by what_changed, root_cause, error_analysis, deploy_impact, detect_anomalies

import { TEMPORAL_CORRELATION_WINDOW_MS } from "../constants.js";

export interface TimestampedEvent {
  timestamp: number; // Unix ms
  type: string;
  description: string;
  [key: string]: unknown;
}

export interface CorrelationResult {
  event: TimestampedEvent;
  correlatedWith: Array<{
    event: TimestampedEvent;
    deltaMs: number;
    label: string; // e.g. "deploy +-2min"
  }>;
}

export function correlateByTimestamp(
  primary: TimestampedEvent[],
  secondary: TimestampedEvent[],
  windowMs: number = TEMPORAL_CORRELATION_WINDOW_MS,
): CorrelationResult[] {
  return primary.map((event) => {
    const correlated = secondary
      .filter(
        (s) => Math.abs(s.timestamp - event.timestamp) <= windowMs,
      )
      .map((s) => ({
        event: s,
        deltaMs: s.timestamp - event.timestamp,
        label: formatDeltaLabel(s.type, s.timestamp - event.timestamp),
      }))
      .sort((a, b) => Math.abs(a.deltaMs) - Math.abs(b.deltaMs));

    return { event, correlatedWith: correlated };
  });
}

export function formatDeltaLabel(type: string, deltaMs: number): string {
  const absDelta = Math.abs(deltaMs);
  const sign = deltaMs >= 0 ? "+" : "-";
  if (absDelta < 60_000) {
    const secs = Math.round(absDelta / 1_000);
    return `${type} ${sign}${secs}s`;
  }
  const mins = Math.round(absDelta / 60_000);
  return `${type} ${sign}${mins}min`;
}

export function findTemporalCorrelations(
  events: TimestampedEvent[],
  windowMs: number = TEMPORAL_CORRELATION_WINDOW_MS,
): string[] {
  const sorted = [...events].sort((a, b) => a.timestamp - b.timestamp);
  const correlations: string[] = [];

  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
      const delta = sorted[j]!.timestamp - sorted[i]!.timestamp;
      if (delta > windowMs) break;
      correlations.push(
        `${sorted[j]!.type} ${formatDeltaLabel(sorted[i]!.type, -delta)} before`,
      );
    }
  }

  return correlations;
}
