// Explainable confidence: weighted components + explicit penalties for data gaps.
import type { DataGap } from "./sources.js";
import { clamp01, round } from "./stats.js";

export interface ConfidenceComponent {
  name: string;
  weight: number;
  /** 0..1 */
  score: number;
  reason: string;
}

export interface Confidence {
  score: number;
  level: "high" | "medium" | "low";
  components: ConfidenceComponent[];
  penalties: Array<{ reason: string; factor: number }>;
}

/**
 * score = (Σ w_i·s_i / Σ w_i) × Π penalty_j
 * Each optional data gap multiplies by `gapFactor` (default 0.8).
 */
export function scoreConfidence(components: ConfidenceComponent[], gaps: DataGap[] = [], gapFactor = 0.8): Confidence {
  const wsum = components.reduce((a, c) => a + c.weight, 0);
  const base = wsum === 0 ? 0 : components.reduce((a, c) => a + c.weight * clamp01(c.score), 0) / wsum;
  const penalties = gaps
    .filter((g) => !g.required)
    .map((g) => ({ reason: `${g.source} ${g.reason}: ${g.impact}`, factor: gapFactor }));
  const score = round(clamp01(penalties.reduce((s, p) => s * p.factor, base)), 2);
  return {
    score,
    level: score >= 0.7 ? "high" : score >= 0.45 ? "medium" : "low",
    components: components.map((c) => ({ ...c, score: round(clamp01(c.score), 2) })),
    penalties,
  };
}

/** Sample-size saturation: n / (n + k). 10 samples with k=10 → 0.5. */
export const sampleScore = (n: number, k = 10): number => (n <= 0 ? 0 : n / (n + k));
