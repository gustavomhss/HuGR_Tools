// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_dlp_compliance_mapping" as const,
  description: `Maps DLP profiles and entries to regulatory compliance requirements and identifies gateway rule coverage gaps.

USE this tool when:
- Mapping DLP profiles to PCI/HIPAA/GDPR requirements
- Assessing DLP coverage for a compliance audit
- Identifying unprotected data categories

DO NOT USE when:
- Investigating a specific DLP violation (use cf_dlp_violation_triage)

TRIGGER PATTERNS: "DLP compliance", "data loss prevention", "PCI DLP", "HIPAA DLP", "GDPR DLP"`,
};
