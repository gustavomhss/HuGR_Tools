// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_dns_migration_validation" as const,
  description: `Validates DNS migration readiness: record inventory, DNSSEC status, and configuration completeness for multiple domains.

USE this tool when:
- Validating DNS records before cutting over to Cloudflare
- Auditing DNS configuration completeness post-migration
- Checking multiple domains for migration readiness

DO NOT USE when:
- Investigating active DNS resolution failures (use cf_dns_incident_triage)

TRIGGER PATTERNS: "DNS migration", "domain migration", "DNS cutover", "DNS validation", "nameserver migration"`,
};
