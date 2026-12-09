// Onset detection over time series: when did the problem start?

import type { Onset } from "./types.js";

export interface Point {
  /** epoch ms */
  t: number;
  v: number;
}

export interface SignalOnset {
  signal: string;
  source: string;
  detected: boolean;
  /** Start of the earliest qualifying breach run in the window. */
  firstBreachMs: number | null;
  /** Start of the most recent qualifying breach run. */
  currentRunStartMs: number | null;
  lastBreachMs: number | null;
  ongoing: boolean;
  breachPoints: number;
  totalPoints: number;
}

/**
 * Find breach runs of at least `minConsecutive` points.
 * @param points series (any order; sorted internally)
 * @param breach predicate deciding whether one point is a breach
 * @returns SignalOnset (detected=false when no qualifying run)
 */
export function detectOnset(
  points: Point[],
  breach: (v: number) => boolean,
  opts: { signal: string; source: string; minConsecutive?: number },
): SignalOnset {
  const min = Math.max(1, opts.minConsecutive ?? 1);
  const sorted = [...points].filter((p) => Number.isFinite(p.v)).sort((a, b) => a.t - b.t);
  let runStart: number | null = null;
  let runLen = 0;
  let first: number | null = null;
  let current: number | null = null;
  let last: number | null = null;
  let breaches = 0;
  for (const p of sorted) {
    if (breach(p.v)) {
      breaches++;
      if (runStart === null) runStart = p.t;
      runLen++;
      if (runLen >= min) {
        if (first === null) first = runStart;
        current = runStart;
        last = p.t;
      }
    } else {
      runStart = null;
      runLen = 0;
    }
  }
  const lastPoint = sorted[sorted.length - 1];
  return {
    signal: opts.signal,
    source: opts.source,
    detected: first !== null,
    firstBreachMs: first,
    currentRunStartMs: current,
    lastBreachMs: last,
    ongoing: first !== null && lastPoint !== undefined && last === lastPoint.t,
    breachPoints: breaches,
    totalPoints: sorted.length,
  };
}

/** Explicit timestamp evidence (e.g. AWS ImpairedSince, policy version CreateDate). */
export function pointOnset(signal: string, source: string, atMs: number | null, ongoing: boolean): SignalOnset {
  return {
    signal,
    source,
    detected: atMs !== null,
    firstBreachMs: atMs,
    currentRunStartMs: atMs,
    lastBreachMs: ongoing ? null : atMs,
    ongoing,
    breachPoints: atMs !== null ? 1 : 0,
    totalPoints: atMs !== null ? 1 : 0,
  };
}

/**
 * Collapse many signal onsets into the protocol Onset block: the earliest
 * detected first breach wins (the first signal to break is usually closest to root cause).
 */
export function summarizeOnset(signals: SignalOnset[], method: string, nowMs: number): Onset {
  const detected = signals.filter((s) => s.detected && s.firstBreachMs !== null);
  if (detected.length === 0) {
    return { detected: false, first_breach_at: null, last_breach_at: null, ongoing: false, duration_minutes: null, signal: null, source: null, method };
  }
  detected.sort((a, b) => (a.firstBreachMs ?? 0) - (b.firstBreachMs ?? 0));
  const head = detected[0]!;
  const ongoing = detected.some((s) => s.ongoing);
  const lasts = detected.map((s) => s.lastBreachMs).filter((x): x is number => x !== null);
  const lastMs = ongoing ? null : lasts.length ? Math.max(...lasts) : null;
  const endMs = ongoing ? nowMs : (lastMs ?? nowMs);
  return {
    detected: true,
    first_breach_at: new Date(head.firstBreachMs!).toISOString(),
    last_breach_at: lastMs !== null ? new Date(lastMs).toISOString() : null,
    ongoing,
    duration_minutes: Math.max(0, Math.round((endMs - head.firstBreachMs!) / 60_000)),
    signal: head.signal,
    source: head.source,
    method,
  };
}

export function mean(xs: number[]): number | null {
  const f = xs.filter(Number.isFinite);
  return f.length ? f.reduce((a, b) => a + b, 0) / f.length : null;
}
export function max(xs: number[]): number | null {
  const f = xs.filter(Number.isFinite);
  return f.length ? Math.max(...f) : null;
}
export function min(xs: number[]): number | null {
  const f = xs.filter(Number.isFinite);
  return f.length ? Math.min(...f) : null;
}
