// Numeric impact estimation — affected volume × unit rates, with explicit provenance.

export interface ImpactRates {
  usd_per_request?: number;
  usd_per_user?: number;
  usd_per_minute?: number;
}

export interface ImpactInput {
  affected_requests?: number | null;
  affected_users?: number | null;
  /** Observed impact duration in minutes. */
  duration_minutes?: number | null;
  /** Requests/min currently failing — drives the "if sustained" projection. */
  failing_requests_per_minute?: number | null;
  /** Rates passed by the caller (highest precedence). */
  rates?: ImpactRates;
  /** Host env (ctx.env) — HUGR_USD_PER_REQUEST / HUGR_USD_PER_USER / HUGR_USD_PER_MINUTE. */
  env?: Record<string, unknown>;
  extra_assumptions?: string[];
}

export type Severity = "SEV1" | "SEV2" | "SEV3" | "SEV4";

export interface ImpactEstimate {
  is_estimate: true;
  affected_requests: number | null;
  affected_users: number | null;
  duration_minutes: number | null;
  usd_estimate: number;
  usd_per_hour_if_sustained: number | null;
  severity: Severity;
  rates_used: Required<ImpactRates>;
  rate_source: Record<keyof ImpactRates, "input" | "env" | "default">;
  assumptions: string[];
}

/** Placeholder defaults — deliberately conservative; override per deployment. */
export const DEFAULT_IMPACT_RATES: Required<ImpactRates> = { usd_per_request: 0.001, usd_per_user: 0.25, usd_per_minute: 0 };
export const IMPACT_ENV_KEYS: Record<keyof ImpactRates, string> = {
  usd_per_request: "HUGR_USD_PER_REQUEST",
  usd_per_user: "HUGR_USD_PER_USER",
  usd_per_minute: "HUGR_USD_PER_MINUTE",
};

function envNumber(env: Record<string, unknown> | undefined, key: string): number | undefined {
  const raw = env?.[key];
  if (raw === undefined || raw === null || raw === "") return undefined;
  const n = typeof raw === "number" ? raw : Number(String(raw));
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

/**
 * Impact = max(requests × $/req, users × $/user) + minutes × $/min.
 * Requests and users overlap (the same people make the requests), so the larger
 * component is used rather than the sum — and the output says so.
 * @param input affected volume, duration, rates and host env
 * @returns dollar estimate, hourly projection, severity and every assumption made
 */
export function estimateImpact(input: ImpactInput): ImpactEstimate {
  const rates = { ...DEFAULT_IMPACT_RATES };
  const source = { usd_per_request: "default", usd_per_user: "default", usd_per_minute: "default" } as ImpactEstimate["rate_source"];
  for (const k of Object.keys(DEFAULT_IMPACT_RATES) as Array<keyof ImpactRates>) {
    const fromInput = input.rates?.[k];
    const fromEnv = envNumber(input.env, IMPACT_ENV_KEYS[k]);
    if (fromInput !== undefined && Number.isFinite(fromInput) && fromInput >= 0) { rates[k] = fromInput; source[k] = "input"; }
    else if (fromEnv !== undefined) { rates[k] = fromEnv; source[k] = "env"; }
  }
  const req = nonNeg(input.affected_requests);
  const users = nonNeg(input.affected_users);
  const dur = nonNeg(input.duration_minutes);
  const reqUsd = req !== null ? req * rates.usd_per_request : 0;
  const userUsd = users !== null ? users * rates.usd_per_user : 0;
  const minUsd = dur !== null ? dur * rates.usd_per_minute : 0;
  const usd = Math.max(reqUsd, userUsd) + minUsd;

  let perHour: number | null = null;
  const frpm = nonNeg(input.failing_requests_per_minute);
  if (frpm !== null) perHour = frpm * 60 * rates.usd_per_request + 60 * rates.usd_per_minute;
  else if (dur !== null && dur > 0) perHour = (usd / dur) * 60;

  const assumptions = [
    "ESTIMATE: affected volume × configured unit rates — not booked revenue.",
    ...(Object.keys(source) as Array<keyof ImpactRates>).map((k) =>
      `${k}=${rates[k]} (${source[k] === "default" ? `placeholder default; set ${IMPACT_ENV_KEYS[k]} or pass correlate.${k}` : source[k]})`),
    "requests and users overlap, so the larger component is used, not their sum.",
    ...(input.extra_assumptions ?? []),
  ];

  const severity: Severity =
    usd >= 10_000 || (users ?? 0) >= 10_000 || (perHour ?? 0) >= 20_000 ? "SEV1"
    : usd >= 1_000 || (users ?? 0) >= 1_000 || (perHour ?? 0) >= 2_000 ? "SEV2"
    : usd >= 50 || (users ?? 0) >= 50 || (req ?? 0) >= 1_000 ? "SEV3"
    : "SEV4";

  return {
    is_estimate: true,
    affected_requests: req,
    affected_users: users,
    duration_minutes: dur,
    usd_estimate: cents(usd),
    usd_per_hour_if_sustained: perHour === null ? null : cents(perHour),
    severity,
    rates_used: rates,
    rate_source: source,
    assumptions,
  };
}

/**
 * Compact money formatting for decision sentences: $940, $2.3k, $1.2M.
 */
export function formatUsd(usd: number): string {
  if (!Number.isFinite(usd)) return "$?";
  const a = Math.abs(usd);
  if (a >= 1_000_000) return `$${(usd / 1_000_000).toFixed(1)}M`;
  if (a >= 1_000) return `$${(usd / 1_000).toFixed(1)}k`;
  if (a >= 10) return `$${Math.round(usd)}`;
  return `$${usd.toFixed(2)}`;
}

/** Compact count formatting: 940, 12.4k, 1.2M. */
export function formatCount(n: number): string {
  const a = Math.abs(n);
  if (a >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (a >= 10_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(Math.round(n));
}

function nonNeg(x: number | null | undefined): number | null {
  return x === null || x === undefined || !Number.isFinite(x) ? null : Math.max(0, x);
}
function cents(x: number): number {
  return Math.round(x * 100) / 100;
}
