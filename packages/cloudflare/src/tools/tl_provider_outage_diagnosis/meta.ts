// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_provider_outage_diagnosis" as const,
  description: `Diagnoses AI provider outages via AI Gateway: error rate analysis, log sampling, and failover verification.

USE this tool when:
- AI provider (OpenAI, Anthropic, etc.) appears down
- AI Gateway showing elevated error rates
- Verifying AI Gateway failover behavior

DO NOT USE when:
- Analyzing AI Gateway costs (use cf_gateway_operations_audit)

TRIGGER PATTERNS: "AI outage", "provider outage", "AI Gateway errors", "model failover", "AI provider down"`,
};
