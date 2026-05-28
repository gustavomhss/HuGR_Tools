// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_dex_baseline_assessment" as const,
  description: `Assesses Digital Experience (DEX) test infrastructure readiness: test inventory, fleet coverage, and colos.

USE this tool when:
- Evaluating DEX test coverage and fleet health
- Baselining DEX infrastructure before onboarding
- Reviewing fleet device distribution across colos

DO NOT USE when:
- Investigating WARP connectivity degradation (use cf_connectivity_investigation)

TRIGGER PATTERNS: "DEX baseline", "digital experience", "DEX test", "fleet assessment", "DEX readiness"`,
};
