// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_dlp_violation_triage" as const,
  description: `Triages a DLP violation alert: retrieves profile/entry details, identifies source device, and checks gateway rules.

USE this tool when:
- A DLP violation alert needs source attribution
- Investigating which user/device triggered a DLP match
- Reviewing DLP profile patterns for a violation

DO NOT USE when:
- Auditing overall DLP compliance coverage (use cf_dlp_compliance_mapping)

TRIGGER PATTERNS: "DLP violation", "DLP alert", "data leak", "DLP triage", "sensitive data detection"`,
};
