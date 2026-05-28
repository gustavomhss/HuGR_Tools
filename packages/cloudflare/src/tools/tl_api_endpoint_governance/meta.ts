// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_api_endpoint_governance" as const,
  description: `Assesses API endpoint governance: shadow API classification review or schema enforcement rollout planning.

USE this tool when:
- Reviewing discovered shadow APIs for classification
- Planning OpenAPI schema validation enforcement rollout
- Auditing API Shield endpoint coverage

DO NOT USE when:
- Investigating WAF rule blocks on API traffic (use cf_waf_rule_investigation)

TRIGGER PATTERNS: "shadow API", "API Shield", "schema enforcement", "API governance", "API endpoint discovery"`,
};
