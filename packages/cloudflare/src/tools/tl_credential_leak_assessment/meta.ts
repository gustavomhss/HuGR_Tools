// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_credential_leak_assessment" as const,
  description: `Assesses leaked credential exposure for a zone: detections, token validation rules, and rate limiting coverage.

USE this tool when:
- Checking if a zone has leaked credential detections
- Reviewing credential stuffing protections
- Auditing auth endpoint rate limiting coverage

DO NOT USE when:
- Investigating API token compromise (use cf_account_security_investigation)

TRIGGER PATTERNS: "credential leak", "leaked credentials", "credential stuffing", "auth endpoint", "leaked password"`,
};
