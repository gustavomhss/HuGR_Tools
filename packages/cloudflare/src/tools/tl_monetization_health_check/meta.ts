// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_monetization_health_check" as const,
  description: `Checks account monetization health: billing standing, zone eligibility, and pay-per-crawl configuration.

USE this tool when:
- Verifying account billing standing for monetization
- Checking zone pay-per-crawl eligibility
- Auditing monetization configuration status

DO NOT USE when:
- Analyzing overall billing costs (use cf_billing_cost_analysis)

TRIGGER PATTERNS: "monetization", "pay-per-crawl", "billing health", "zone eligibility"`,
};
