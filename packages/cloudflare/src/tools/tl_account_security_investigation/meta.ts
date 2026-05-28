// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_account_security_investigation" as const,
  description: `Investigates account-level security events by correlating audit logs, API tokens, and member activity within a time window.

USE this tool when:
- Responding to a SIEM alert about suspicious account activity
- Investigating potentially compromised API tokens
- Auditing account member actions during a security event

DO NOT USE when:
- Investigating zone-level WAF or DDoS events (use cf_waf_incident_triage)

TRIGGER PATTERNS: "account compromise", "audit log", "API token leak", "suspicious activity", "security investigation"`,
};
