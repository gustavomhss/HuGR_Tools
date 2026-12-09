// Parallel source runner with degraded-mode tracking (Promise.allSettled).
import { sanitizeForError } from "@hugr/kernel/formatter";

export interface SourceSpec<T> {
  /** Required sources abort the tool (isError) when they fail. */
  required: boolean;
  /** null => source not configured (credentials missing); recorded as a gap. */
  run: (() => Promise<T>) | null;
  /** What the tool loses without this source (shown in data_gaps). */
  impact: string;
}

export interface DataGap {
  source: string;
  reason: "not_configured" | "failed";
  detail: string;
  impact: string;
  required: boolean;
}

export type SourceValues<S extends Record<string, SourceSpec<unknown>>> = {
  [K in keyof S]: S[K] extends SourceSpec<infer T> ? T | undefined : never;
};

export interface SourceRun<S extends Record<string, SourceSpec<unknown>>> {
  values: SourceValues<S>;
  gaps: DataGap[];
  /** true when any optional source is missing/failed. */
  degraded: boolean;
  /** First failed required source, if any. */
  fatal: DataGap | null;
  ok: Array<keyof S & string>;
}

function describe(err: unknown): string {
  // Never surface raw provider errors / tokens: sanitize before they reach data_gaps.
  return sanitizeForError(err instanceof Error ? err.message : String(err)).slice(0, 300);
}

export async function runSources<S extends Record<string, SourceSpec<unknown>>>(specs: S): Promise<SourceRun<S>> {
  const names = Object.keys(specs) as Array<keyof S & string>;
  const settled = await Promise.allSettled(
    names.map((n) => {
      const run = specs[n]?.run;
      return run ? run() : Promise.reject(new NotConfigured());
    }),
  );
  const values = {} as Record<string, unknown>;
  const gaps: DataGap[] = [];
  const ok: Array<keyof S & string> = [];
  settled.forEach((r, i) => {
    const name = names[i] as keyof S & string;
    const spec = specs[name] as SourceSpec<unknown>;
    if (r.status === "fulfilled") {
      values[name] = r.value;
      ok.push(name);
      return;
    }
    values[name] = undefined;
    const notConfigured = r.reason instanceof NotConfigured;
    gaps.push({
      source: name,
      reason: notConfigured ? "not_configured" : "failed",
      detail: notConfigured ? "credentials/config not provided" : describe(r.reason),
      impact: spec.impact,
      required: spec.required,
    });
  });
  const fatal = gaps.find((g) => g.required) ?? null;
  return { values: values as SourceValues<S>, gaps, degraded: gaps.some((g) => !g.required), fatal, ok };
}

class NotConfigured extends Error {
  constructor() {
    super("not configured");
  }
}
