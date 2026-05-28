// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_platform_incident_triage" as const,
  description: `Triages platform primitive incidents: Queue DLQ overflow, D1 latency spikes, or Workflow failure rate.

USE this tool when:
- Queue dead-letter queue overflowing
- D1 database experiencing latency spikes
- Workflow failure rate increasing

DO NOT USE when:
- Surveying infrastructure inventory (use cf_pipeline_infrastructure_survey)

TRIGGER PATTERNS: "Queue DLQ", "D1 incident", "Workflow failure", "platform incident", "queue overflow"`,
};
