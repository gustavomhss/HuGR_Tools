// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_abuse_case_investigation" as const,
  description: `Investigates a Cloudflare abuse report by retrieving case details, email thread, and mitigation history.

USE this tool when:
- An abuse report needs case review and resolution tracking
- Investigating Trust & Safety complaints against hosted content

DO NOT USE when:
- Reporting new abuse (this tool reads existing reports, not creates them)

TRIGGER PATTERNS: "abuse report", "trust and safety", "abuse case", "complaint investigation"`,
};
