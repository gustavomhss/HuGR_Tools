// Degraded-path runner — every signal is fetched in parallel; a failed or
// unconfigured provider costs an explicit, named confidence penalty instead of
// failing the whole tool.

export type SignalStatus = "ok" | "failed" | "not_configured";

export interface SignalOutcome {
  signal: string;
  provider: string;
  status: SignalStatus;
  /** Penalty applied to confidence for this signal (0 when ok). */
  penalty: number;
  /** Sanitized reason — never a raw provider body, token or URL. */
  reason: string | null;
  /** What the on-call should do about the gap. */
  fallback: string;
}

export interface SignalSpec<T> {
  provider: string;
  /** Confidence lost if this signal is missing. */
  weight: number;
  /** What to do when this signal is down — rendered in the degraded section. */
  fallback: string;
  /** `null` ⇒ not configured (missing credentials or input); skipped, penalty applied. */
  run: (() => Promise<T>) | null;
}

export type SignalSpecs = Record<string, SignalSpec<unknown>>;
export type SignalValues<S extends SignalSpecs> = {
  [K in keyof S]?: S[K] extends SignalSpec<infer T> ? T : never;
};

export interface DegradedRun<S extends SignalSpecs> {
  values: SignalValues<S>;
  outcomes: SignalOutcome[];
  /** Sum of missing-signal weights, capped at 0.9. */
  confidence_penalty: number;
}

/**
 * Run named signal fetchers with Promise.allSettled semantics.
 * @param specs signal name → provider, weight, fallback, fetcher (or null when unconfigured)
 * @returns values for the signals that resolved, a per-signal outcome list, and the total penalty
 */
export async function runSignals<S extends SignalSpecs>(specs: S): Promise<DegradedRun<S>> {
  const keys = Object.keys(specs);
  const settled = await Promise.allSettled(keys.map((k) => {
    const run = specs[k]!.run;
    return run ? run() : Promise.resolve(NOT_CONFIGURED);
  }));
  const values: Record<string, unknown> = {};
  const outcomes: SignalOutcome[] = [];
  let penalty = 0;
  settled.forEach((s, i) => {
    const key = keys[i]!;
    const spec = specs[key]!;
    if (s.status === "fulfilled" && s.value !== NOT_CONFIGURED) {
      values[key] = s.value;
      outcomes.push({ signal: key, provider: spec.provider, status: "ok", penalty: 0, reason: null, fallback: spec.fallback });
      return;
    }
    const status: SignalStatus = s.status === "fulfilled" ? "not_configured" : "failed";
    penalty += spec.weight;
    outcomes.push({
      signal: key,
      provider: spec.provider,
      status,
      penalty: spec.weight,
      reason: status === "not_configured" ? "credentials or input not supplied" : describeFailure(s.status === "rejected" ? s.reason : null),
      fallback: spec.fallback,
    });
  });
  return { values: values as SignalValues<S>, outcomes, confidence_penalty: Math.min(0.9, round2(penalty)) };
}

/**
 * Final confidence: base evidence score minus degraded penalties, clamped to [0.05, 0.99].
 */
export function applyPenalty(base: number, penalty: number): number {
  return Math.max(0.05, Math.min(0.99, round2(base - penalty)));
}

const NOT_CONFIGURED = Symbol("not_configured");

/**
 * Reduce an error to a short, safe description: HTTP status / timeout / circuit state.
 * Never echoes response bodies, URLs or credentials.
 */
export function describeFailure(e: unknown): string {
  const status = (e as { status?: unknown } | null)?.status;
  if (typeof status === "number") {
    if (status === 401 || status === 403) return `HTTP ${status} (credentials rejected or missing scope)`;
    if (status === 429) return "HTTP 429 (rate limited)";
    return `HTTP ${status}`;
  }
  const msg = e instanceof Error ? e.message : String(e ?? "unknown error");
  if (/timed? ?out|abort/i.test(msg)) return "timeout";
  if (/circuit/i.test(msg)) return "circuit breaker open";
  const m = /\b([45]\d\d)\b/.exec(msg);
  if (m) return `HTTP ${m[1]}`;
  if (/format|invalid/i.test(msg)) return "invalid credential format";
  return "provider error";
}

function round2(x: number): number {
  return Math.round(x * 100) / 100;
}
