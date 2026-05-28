// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_zaraz_migration_readiness" as const,
  description: `Assesses Zaraz tag migration readiness: current config, history, consent status, and cross-zone comparison.

USE this tool when:
- Planning Zaraz tag changes (e.g., UA to GA4 migration)
- Auditing Zaraz configuration across zones
- Reviewing Zaraz consent and history settings

DO NOT USE when:
- Investigating client-side scripts (use cf_client_side_threat_analysis)

TRIGGER PATTERNS: "Zaraz migration", "Zaraz tags", "tag management", "GA4 migration", "Zaraz config"`,
};
