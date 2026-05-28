// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_email_forwarding_verification" as const,
  description: `Verifies email routing rules against expected forwarding mappings and checks catch-all and DNS configuration.

USE this tool when:
- Validating email forwarding rules are correctly configured
- Checking catch-all routing behavior
- Auditing email routing DNS records

DO NOT USE when:
- Fixing SPF/DKIM/DMARC issues (use cf_email_auth_remediation)

TRIGGER PATTERNS: "email forwarding", "email routing", "catch-all", "email verification", "mail routing"`,
};
