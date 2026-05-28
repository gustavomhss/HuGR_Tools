// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_resource_catalog_review" as const,
  description: `Reviews resource library catalog: application inventory with staleness classification and usage assessment.

USE this tool when:
- Auditing resource catalog for stale applications
- Identifying deprecated or unused resources
- Reviewing application lifecycle status

DO NOT USE when:
- Auditing resource sharing between accounts (use cf_resource_sharing_audit)

TRIGGER PATTERNS: "resource catalog", "stale applications", "resource review", "application inventory"`,
};
