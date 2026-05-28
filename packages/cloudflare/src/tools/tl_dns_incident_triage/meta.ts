// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_dns_incident_triage" as const,
  description: `Triages DNS incidents: resolution failures, sync failures, or degradation by checking records, DNSSEC, and firewall clusters.

USE this tool when:
- DNS resolution is failing for a domain
- Investigating DNS sync or propagation issues
- Checking DNSSEC configuration during an outage

DO NOT USE when:
- Validating DNS records during migration (use cf_dns_migration_validation)

TRIGGER PATTERNS: "DNS incident", "DNS failure", "DNSSEC issue", "DNS resolution", "DNS outage"`,
};
