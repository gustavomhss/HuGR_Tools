// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_page_speed_baseline" as const,
  description: `Establishes page speed baselines: Observatory test availability, RUM config, and URL filter rule coverage.

USE this tool when:
- Setting up speed monitoring for a page
- Checking existing Observatory test results
- Reviewing RUM URL filter coverage

DO NOT USE when:
- Investigating performance regression (use cf_performance_regression_analysis)

TRIGGER PATTERNS: "page speed", "Observatory", "RUM baseline", "speed test", "Core Web Vitals"`,
};
