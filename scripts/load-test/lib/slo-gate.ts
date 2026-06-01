/**
 * scripts/load-test/lib/slo-gate.ts
 *
 * The shared SLO gate: loads `scripts/load-test/slo-gate.json` and turns a set
 * of measured metrics into a PASS / WARN / FAIL verdict. Both the load runner
 * (`scripts/load-test/runner.ts`) and the chaos runner
 * (`scripts/chaos-bench/runner.ts`) consume this module so the thresholds live
 * in exactly one place.
 *
 * Verdict bands per metric (all metrics are "lower is better"):
 *   value <= warn          -> PASS
 *   warn  < value <= fail  -> WARN
 *   value >  fail          -> FAIL
 *
 * A scenario's verdict is the worst band across all of its evaluated metrics.
 * A `null` threshold for a metric disables that metric for the scenario.
 *
 * Zero extra install: pure Node built-ins + JSON.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// ─── Types ─────────────────────────────────────────────────────────────────

export type Verdict = "PASS" | "WARN" | "FAIL";

/** A single metric's warn/fail ceilings, or `null` to disable the metric. */
export interface Band {
  warn: number;
  fail: number;
}

export type ThresholdSet = {
  latencyP95Ms?: Band | null;
  latencyP99Ms?: Band | null;
  errorRate?: Band | null;
  rssGrowthMb?: Band | null;
};

interface SloGateFile {
  version: number;
  failOnWarn: boolean;
  defaults: Required<{ [K in keyof ThresholdSet]: Band }>;
  scenarioOverrides?: Record<string, Partial<ThresholdSet> & { $comment?: string }>;
}

/** Measured values for a single scenario. Any field may be omitted (not measured). */
export interface Metrics {
  latencyP95Ms?: number;
  latencyP99Ms?: number;
  errorRate?: number;
  rssGrowthMb?: number;
}

/** Per-metric evaluation detail — surfaced for human-readable reports. */
export interface MetricVerdict {
  metric: keyof ThresholdSet;
  value: number;
  band: Band;
  verdict: Verdict;
}

export interface ScenarioVerdict {
  scenario: string;
  verdict: Verdict;
  /** Only metrics that were both measured and have an active (non-null) threshold. */
  metrics: MetricVerdict[];
}

// ─── Gate loading ──────────────────────────────────────────────────────────

const DEFAULT_GATE_PATH = resolve(
  new URL("..", import.meta.url).pathname,
  "slo-gate.json",
);

/**
 * Loads and validates the SLO gate file. Throws a descriptive error if the
 * file is missing or structurally invalid — the runners surface this rather
 * than silently running without a gate.
 */
export function loadSloGate(path: string = DEFAULT_GATE_PATH): SloGateFile {
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch (err) {
    throw new Error(`SLO gate file not readable at ${path}: ${(err as Error).message}`);
  }
  let parsed: SloGateFile;
  try {
    parsed = JSON.parse(raw) as SloGateFile;
  } catch (err) {
    throw new Error(`SLO gate file is not valid JSON (${path}): ${(err as Error).message}`);
  }
  if (!parsed.defaults || typeof parsed.defaults !== "object") {
    throw new Error(`SLO gate file ${path} is missing a "defaults" object`);
  }
  const required: Array<keyof ThresholdSet> = [
    "latencyP95Ms",
    "latencyP99Ms",
    "errorRate",
    "rssGrowthMb",
  ];
  for (const key of required) {
    const band = parsed.defaults[key];
    if (!band || typeof band.warn !== "number" || typeof band.fail !== "number") {
      throw new Error(`SLO gate file ${path}: defaults.${key} must be { warn, fail }`);
    }
    if (band.warn > band.fail) {
      throw new Error(`SLO gate file ${path}: defaults.${key}.warn (${band.warn}) must be <= fail (${band.fail})`);
    }
  }
  parsed.failOnWarn = parsed.failOnWarn === true;
  return parsed;
}

// ─── Threshold resolution ──────────────────────────────────────────────────

/**
 * Resolves the effective thresholds for a scenario: the defaults, with any
 * per-scenario override merged on top. An override value of `null` disables
 * that metric. `key` is matched against `scenarioOverrides` exactly (load
 * scenarios use the scenario name; chaos uses the scenario id, e.g. "ch01").
 */
export function resolveThresholds(gate: SloGateFile, key: string): ThresholdSet {
  const base: ThresholdSet = { ...gate.defaults };
  const override = gate.scenarioOverrides?.[key];
  if (!override) return base;
  const merged: ThresholdSet = { ...base };
  for (const metric of Object.keys(override) as Array<keyof typeof override>) {
    if (metric === "$comment") continue;
    // `null` explicitly disables a metric; a Band replaces the default.
    merged[metric as keyof ThresholdSet] = override[metric] as Band | null;
  }
  return merged;
}

// ─── Verdict evaluation ────────────────────────────────────────────────────

const ORDER: Record<Verdict, number> = { PASS: 0, WARN: 1, FAIL: 2 };

/** Returns the worse of two verdicts. */
export function worst(a: Verdict, b: Verdict): Verdict {
  return ORDER[a] >= ORDER[b] ? a : b;
}

function bandVerdict(value: number, band: Band): Verdict {
  if (value > band.fail) return "FAIL";
  if (value > band.warn) return "WARN";
  return "PASS";
}

/**
 * Evaluates a scenario's measured metrics against its resolved thresholds.
 * Metrics that were not measured (undefined) or are disabled (null threshold)
 * are skipped. A scenario with no active metrics is PASS by definition.
 */
export function evaluateScenario(
  scenario: string,
  metrics: Metrics,
  thresholds: ThresholdSet,
): ScenarioVerdict {
  const details: MetricVerdict[] = [];
  let verdict: Verdict = "PASS";

  const keys: Array<keyof ThresholdSet> = [
    "latencyP95Ms",
    "latencyP99Ms",
    "errorRate",
    "rssGrowthMb",
  ];

  for (const key of keys) {
    const band = thresholds[key];
    const value = metrics[key];
    if (band == null || value == null || !Number.isFinite(value)) continue;
    const v = bandVerdict(value, band);
    details.push({ metric: key, value, band, verdict: v });
    verdict = worst(verdict, v);
  }

  return { scenario, verdict, metrics: details };
}

/**
 * Combines per-scenario verdicts into an overall run verdict and an exit code.
 * FAIL always exits 1; WARN exits 1 only when `failOnWarn` is set.
 */
export function overallVerdict(
  scenarios: ScenarioVerdict[],
  failOnWarn: boolean,
): { verdict: Verdict; exitCode: number } {
  let verdict: Verdict = "PASS";
  for (const s of scenarios) verdict = worst(verdict, s.verdict);
  const exitCode =
    verdict === "FAIL" || (verdict === "WARN" && failOnWarn) ? 1 : 0;
  return { verdict, exitCode };
}

// ─── Formatting helpers ────────────────────────────────────────────────────

/** Compact one-line reason string for the metrics that drove a verdict. */
export function explain(sv: ScenarioVerdict): string {
  const breached = sv.metrics.filter((m) => m.verdict !== "PASS");
  if (breached.length === 0) return "all metrics within PASS band";
  return breached
    .map(
      (m) =>
        `${m.metric}=${m.value.toFixed(m.metric === "errorRate" ? 4 : 1)} ` +
        `(${m.verdict} @ warn>${m.band.warn}/fail>${m.band.fail})`,
    )
    .join(", ");
}

export { DEFAULT_GATE_PATH };
