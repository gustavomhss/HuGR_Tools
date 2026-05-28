// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_domain_portfolio_audit" as const,
  description: `Audits domain portfolio: in-progress transfers with deadline tracking or quarterly renewal audit with expiration risk.

USE this tool when:
- Tracking bulk domain transfer progress
- Auditing domain renewals and expiration risk
- Detecting orphaned domains without active zones

DO NOT USE when:
- Checking DNS records for a single domain (use cf_dns_incident_triage)

TRIGGER PATTERNS: "domain portfolio", "domain transfer", "domain renewal", "domain expiry", "registrar audit"`,
};
