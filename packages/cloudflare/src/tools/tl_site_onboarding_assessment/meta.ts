// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_site_onboarding_assessment" as const,
  description: `Assesses Magic WAN site onboarding readiness: existing site inventory, interconnects, and template selection.

USE this tool when:
- Planning a new Magic WAN site deployment
- Reviewing existing sites as configuration templates
- Checking interconnect availability at target facility

DO NOT USE when:
- Investigating existing tunnel issues (use cf_emergency_network_triage)

TRIGGER PATTERNS: "site onboarding", "Magic WAN site", "new site", "site assessment", "WAN onboarding"`,
};
