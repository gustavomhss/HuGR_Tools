// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_performance_regression_analysis" as const,
  description: `Analyzes performance regressions: Observatory speed tests, cache analytics, and metric segmentation around a change point.

USE this tool when:
- Page performance degraded after a deployment
- Investigating cache hit ratio drops
- Analyzing before/after performance metrics

DO NOT USE when:
- Setting up initial speed baselines (use cf_page_speed_baseline)

TRIGGER PATTERNS: "performance regression", "speed regression", "cache miss", "TTFB increase", "performance drop"`,
};
