// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_firewall_effectiveness_audit" as const,
  description: `Audits a DNS Firewall cluster: configuration, cache settings, upstream health, and query analytics.

USE this tool when:
- Auditing DNS Firewall cluster effectiveness
- Reviewing cache hit ratios and upstream configurations
- Investigating DNS Firewall query patterns

DO NOT USE when:
- Investigating DNS record resolution issues (use cf_dns_incident_triage)

TRIGGER PATTERNS: "DNS Firewall", "firewall effectiveness", "DNS cache", "upstream DNS", "firewall audit"`,
};
