// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_gateway_rule_audit" as const,
  description: `Audits Zero Trust Gateway DNS/HTTP/network rules and associated lists for policy compliance review.

USE this tool when:
- Auditing Gateway firewall rules against security policy
- Reviewing DNS/HTTP/network rule configurations
- Checking Gateway list contents and rule coverage

DO NOT USE when:
- Investigating Access application configs (use cf_access_architecture_landscape)

TRIGGER PATTERNS: "Gateway rules", "Zero Trust Gateway", "DNS policy", "HTTP policy", "gateway audit"`,
};
