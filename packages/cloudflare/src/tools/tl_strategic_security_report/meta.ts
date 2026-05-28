// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_strategic_security_report" as const,
  description: `Generates strategic security reports: CISO attack surface briefing or quarterly PIR alignment review.

USE this tool when:
- Preparing CISO-level attack surface briefing
- Quarterly PIR/RFI portfolio alignment review
- Correlating attack surface issues with threat campaigns

DO NOT USE when:
- Investigating a specific security incident (use cf_account_security_investigation)

TRIGGER PATTERNS: "CISO briefing", "attack surface", "strategic security", "PIR alignment", "security report"`,
};
