// Degraded-path tracking. Every upstream call goes through `attempt`, which
// never throws: on failure it records a DegradedEntry (with a confidence
// penalty) and returns undefined so the tool keeps producing a partial verdict.

import type { DegradedCode, DegradedEntry, SourceStatus } from "./types.js";

const SECRET_PATTERNS: RegExp[] = [
  /\b(AKIA|ASIA)[A-Z0-9]{16}\b/g, // AWS access key ids
  /\b[0-9a-f]{40}\b/gi, // DD app keys / AWS secret-like hex
  /\b[0-9a-f]{32}\b/gi, // DD api keys
  /[A-Za-z0-9/+=]{40,}/g, // long base64 blobs (secret keys, session tokens)
];

/** Strip anything that looks like a credential and bound the length. */
export function redact(text: string, max = 180): string {
  let out = text;
  for (const re of SECRET_PATTERNS) out = out.replace(re, "[redacted]");
  out = out.replace(/[\r\n]+/g, " ");
  return out.length > max ? `${out.slice(0, max)}…` : out;
}

interface ErrLike {
  name?: string;
  Code?: string;
  code?: string;
  message?: string;
  $metadata?: { httpStatusCode?: number };
}

/** Map an AWS SDK / fetch error to a degraded code without leaking secrets. */
export function classifyError(err: unknown): { code: DegradedCode; reason: string } {
  const e = (err ?? {}) as ErrLike;
  const name = String(e.name ?? e.Code ?? e.code ?? "Error");
  const msg = String(e.message ?? err ?? "");
  const status = e.$metadata?.httpStatusCode;
  const hay = `${name} ${msg}`;
  let code: DegradedCode = "upstream_error";
  if (/AccessDenied|UnauthorizedOperation|Forbidden|NotAuthorized|\b403\b|\b401\b/i.test(hay) || status === 403) {
    code = "access_denied";
  } else if (/Throttl|RequestLimitExceeded|TooManyRequests|Rate exceeded|SlowDown|\b429\b/i.test(hay) || status === 429) {
    code = "throttled";
  } else if (/timeout|timed out|AbortError/i.test(hay)) {
    code = "timeout";
  } else if (/NotFound|NoSuch|does not exist|\b404\b/i.test(hay) || status === 404) {
    code = "not_found";
  }
  return { code, reason: redact(`${name}: ${msg}`) };
}

export interface AttemptOptions {
  /** Confidence penalty (0..1) applied multiplicatively when this source fails. */
  penalty: number;
  /** What the verdict loses when this source is missing. */
  impact: string;
  /** Record count extractor for the join/source table. */
  count?: (value: unknown) => number;
}

export class DegradedTracker {
  readonly entries: DegradedEntry[] = [];
  readonly sources: SourceStatus[] = [];

  constructor(private readonly now: () => number = () => Date.now()) {}

  async attempt<T>(source: string, fn: () => Promise<T>, opts: AttemptOptions): Promise<T | undefined> {
    const started = this.now();
    try {
      const value = await fn();
      const records = opts.count ? opts.count(value) : Array.isArray(value) ? value.length : 1;
      this.sources.push({ source, status: "ok", records, latency_ms: this.now() - started });
      return value;
    } catch (err) {
      const { code, reason } = classifyError(err);
      this.entries.push({ source, code, reason, impact: opts.impact, confidence_penalty: opts.penalty });
      this.sources.push({ source, status: "degraded", records: 0, latency_ms: this.now() - started });
      return undefined;
    }
  }

  /** Record a source that was deliberately not called (missing config, disabled, not applicable). */
  skip(source: string, code: DegradedCode, reason: string, impact: string, penalty: number): void {
    this.entries.push({ source, code, reason: redact(reason), impact, confidence_penalty: penalty });
    this.sources.push({ source, status: "skipped", records: 0 });
  }

  /** Partial-data note on a source that otherwise succeeded (e.g. pagination cap hit). */
  partial(source: string, reason: string, impact: string, penalty: number): void {
    this.entries.push({ source, code: "partial_data", reason: redact(reason), impact, confidence_penalty: penalty });
  }

  has(source: string): boolean {
    return this.entries.some((e) => e.source === source);
  }

  okCount(): number {
    return this.sources.filter((s) => s.status === "ok").length;
  }

  /** Multiplicative confidence: base × Π(1 − penalty). Floored at 0.05 so a partial verdict is never "certain zero". */
  confidence(base: number): number {
    const factor = this.entries.reduce((acc, e) => acc * (1 - Math.min(Math.max(e.confidence_penalty, 0), 0.95)), 1);
    return Math.round(Math.max(0.05, Math.min(1, base * factor)) * 100) / 100;
  }
}
