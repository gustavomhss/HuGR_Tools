// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_security_posture_audit" as const,
  description: `Audits security posture across zones: TLS certificate expiration tracking or WAF policy coverage assessment.

USE this tool when:
- Auditing TLS certificates for expiration risk
- Assessing WAF coverage across zones
- Running PCI-DSS scoped security review

DO NOT USE when:
- Investigating active WAF incidents (use cf_waf_incident_triage)

TRIGGER PATTERNS: "security posture", "TLS audit", "certificate expiry", "WAF coverage", "security audit"`,
};
