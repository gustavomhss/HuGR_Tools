// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_email_auth_remediation" as const,
  description: `Diagnoses email authentication failures by analyzing SPF, DKIM, and DMARC DNS records for a domain.

USE this tool when:
- Emails failing SPF/DKIM/DMARC validation
- Troubleshooting email deliverability issues
- Auditing email authentication DNS records

DO NOT USE when:
- Verifying email forwarding rules (use cf_email_forwarding_verification)

TRIGGER PATTERNS: "SPF failure", "DKIM failure", "DMARC", "email auth", "email deliverability"`,
};
