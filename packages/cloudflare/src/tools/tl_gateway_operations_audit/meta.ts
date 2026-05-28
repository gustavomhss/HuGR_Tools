// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_gateway_operations_audit" as const,
  description: `Audits AI Gateway operations: cost spike analysis with log inspection or evaluation quality review.

USE this tool when:
- AI Gateway costs spiked unexpectedly
- Reviewing AI Gateway evaluation quality scores
- Auditing gateway log patterns for anomalies

DO NOT USE when:
- Investigating AI model availability (use cf_model_catalog_explorer)
- Diagnosing AI provider outages (use cf_provider_outage_diagnosis)

TRIGGER PATTERNS: "AI Gateway", "gateway cost", "gateway audit", "AI cost spike", "gateway evaluation"`,
};
