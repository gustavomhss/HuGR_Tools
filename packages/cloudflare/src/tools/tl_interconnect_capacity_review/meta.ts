// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_interconnect_capacity_review" as const,
  description: `Reviews CNI interconnect capacity: slot availability, utilization, and expansion options at a facility.

USE this tool when:
- Interconnect utilization approaching capacity
- Planning capacity expansion at a facility
- Reviewing available interconnect slots

DO NOT USE when:
- Onboarding a new Magic Transit site (use cf_site_onboarding_assessment)

TRIGGER PATTERNS: "interconnect capacity", "CNI review", "facility capacity", "interconnect slots", "CNI expansion"`,
};
