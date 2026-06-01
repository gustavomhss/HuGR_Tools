/**
 * Tests for scripts/load-test/lib/slo-gate.ts — the shared SLO gate consumed by
 * the load runner and chaos runner.
 *
 * Run: pnpm exec vitest run scripts/load-test/lib/slo-gate.test.ts
 */

import { describe, it, expect } from "vitest";
import {
  loadSloGate,
  resolveThresholds,
  evaluateScenario,
  overallVerdict,
  worst,
  explain,
  type Metrics,
  type ScenarioVerdict,
  type ThresholdSet,
} from "./slo-gate.js";

describe("worst()", () => {
  it("orders verdicts PASS < WARN < FAIL", () => {
    expect(worst("PASS", "WARN")).toBe("WARN");
    expect(worst("WARN", "PASS")).toBe("WARN");
    expect(worst("WARN", "FAIL")).toBe("FAIL");
    expect(worst("FAIL", "PASS")).toBe("FAIL");
    expect(worst("PASS", "PASS")).toBe("PASS");
  });
});

describe("loadSloGate()", () => {
  it("loads and validates the shipped slo-gate.json", () => {
    const gate = loadSloGate();
    expect(gate.version).toBeGreaterThanOrEqual(1);
    expect(gate.defaults.latencyP95Ms.warn).toBeLessThanOrEqual(gate.defaults.latencyP95Ms.fail);
    expect(gate.defaults.errorRate).toBeDefined();
    expect(typeof gate.failOnWarn).toBe("boolean");
  });

  it("throws a descriptive error on a missing file", () => {
    expect(() => loadSloGate("/nonexistent/slo-gate.json")).toThrow(/not readable/);
  });
});

describe("resolveThresholds()", () => {
  const gate = loadSloGate();

  it("returns defaults for an unknown scenario", () => {
    const t = resolveThresholds(gate, "no-such-scenario");
    expect(t.latencyP95Ms).toEqual(gate.defaults.latencyP95Ms);
    expect(t.errorRate).toEqual(gate.defaults.errorRate);
  });

  it("merges a partial override over the defaults", () => {
    const t = resolveThresholds(gate, "tools/call burst 1000 users");
    // p95/p99 are overridden (relaxed) for the burst scenario...
    expect(t.latencyP95Ms).not.toEqual(gate.defaults.latencyP95Ms);
    // ...but error-rate falls back to the default.
    expect(t.errorRate).toEqual(gate.defaults.errorRate);
  });

  it("disables a metric when the override sets it to null", () => {
    const t = resolveThresholds(gate, "rate-limit stress (single user spam)");
    expect(t.errorRate).toBeNull();
  });
});

describe("evaluateScenario()", () => {
  const thresholds: ThresholdSet = {
    latencyP95Ms: { warn: 800, fail: 2000 },
    latencyP99Ms: { warn: 1500, fail: 3000 },
    errorRate: { warn: 0.01, fail: 0.05 },
    rssGrowthMb: { warn: 50, fail: 150 },
  };

  it("returns PASS when every metric is within the warn band", () => {
    const m: Metrics = { latencyP95Ms: 100, latencyP99Ms: 200, errorRate: 0, rssGrowthMb: 10 };
    expect(evaluateScenario("s", m, thresholds).verdict).toBe("PASS");
  });

  it("WARNs when a metric sits between warn and fail", () => {
    const m: Metrics = { latencyP95Ms: 1000, errorRate: 0 };
    expect(evaluateScenario("s", m, thresholds).verdict).toBe("WARN");
  });

  it("FAILs when any metric exceeds the fail ceiling", () => {
    const m: Metrics = { latencyP95Ms: 100, errorRate: 0.2 };
    const v = evaluateScenario("s", m, thresholds);
    expect(v.verdict).toBe("FAIL");
    expect(v.metrics.find((d) => d.metric === "errorRate")?.verdict).toBe("FAIL");
  });

  it("takes the worst band across all metrics", () => {
    const m: Metrics = { latencyP95Ms: 1000 /* WARN */, errorRate: 0.2 /* FAIL */ };
    expect(evaluateScenario("s", m, thresholds).verdict).toBe("FAIL");
  });

  it("is exactly at the warn boundary => PASS (warn is inclusive)", () => {
    const m: Metrics = { latencyP95Ms: 800 };
    expect(evaluateScenario("s", m, thresholds).verdict).toBe("PASS");
  });

  it("skips metrics that were not measured", () => {
    const m: Metrics = {}; // nothing measured
    const v = evaluateScenario("s", m, thresholds);
    expect(v.verdict).toBe("PASS");
    expect(v.metrics).toHaveLength(0);
  });

  it("skips metrics with a disabled (null) threshold even if measured high", () => {
    const disabled: ThresholdSet = { ...thresholds, errorRate: null };
    const m: Metrics = { errorRate: 0.9 };
    expect(evaluateScenario("s", m, disabled).verdict).toBe("PASS");
  });

  it("ignores non-finite measured values", () => {
    const m: Metrics = { latencyP99Ms: NaN };
    const v = evaluateScenario("s", m, thresholds);
    expect(v.metrics).toHaveLength(0);
  });
});

describe("overallVerdict()", () => {
  const v = (verdict: "PASS" | "WARN" | "FAIL"): ScenarioVerdict => ({
    scenario: verdict,
    verdict,
    metrics: [],
  });

  it("is PASS with exit 0 when all scenarios pass", () => {
    expect(overallVerdict([v("PASS"), v("PASS")], false)).toEqual({ verdict: "PASS", exitCode: 0 });
  });

  it("FAIL always exits 1", () => {
    expect(overallVerdict([v("PASS"), v("FAIL")], false)).toEqual({ verdict: "FAIL", exitCode: 1 });
  });

  it("WARN exits 0 by default but 1 under failOnWarn", () => {
    expect(overallVerdict([v("WARN")], false)).toEqual({ verdict: "WARN", exitCode: 0 });
    expect(overallVerdict([v("WARN")], true)).toEqual({ verdict: "WARN", exitCode: 1 });
  });

  it("an empty run is a PASS", () => {
    expect(overallVerdict([], false)).toEqual({ verdict: "PASS", exitCode: 0 });
  });
});

describe("explain()", () => {
  it("summarises only the breaching metrics", () => {
    const sv: ScenarioVerdict = {
      scenario: "s",
      verdict: "FAIL",
      metrics: [
        { metric: "latencyP95Ms", value: 100, band: { warn: 800, fail: 2000 }, verdict: "PASS" },
        { metric: "errorRate", value: 0.2, band: { warn: 0.01, fail: 0.05 }, verdict: "FAIL" },
      ],
    };
    const s = explain(sv);
    expect(s).toContain("errorRate");
    expect(s).not.toContain("latencyP95Ms");
  });

  it("reports a clean summary when nothing breached", () => {
    const sv: ScenarioVerdict = { scenario: "s", verdict: "PASS", metrics: [] };
    expect(explain(sv)).toMatch(/within PASS band/);
  });
});
