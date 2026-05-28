// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_pipeline_infrastructure_survey" as const,
  description: `Surveys pipeline infrastructure primitives: Queues, Pipelines, R2 buckets, Hyperdrive, and Workers inventory.

USE this tool when:
- Auditing data pipeline resource inventory
- Reviewing Queues/Pipelines/R2 configuration
- Planning pipeline infrastructure changes

DO NOT USE when:
- Investigating specific platform incidents (use cf_platform_incident_triage)

TRIGGER PATTERNS: "pipeline survey", "Queues inventory", "R2 buckets", "pipeline infrastructure"`,
};
