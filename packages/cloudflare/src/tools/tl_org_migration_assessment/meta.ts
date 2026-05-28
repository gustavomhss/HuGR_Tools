// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_org_migration_assessment" as const,
  description: `Assesses organization migration readiness: entitlements, members, zone inventory, and post-migration verification.

USE this tool when:
- Planning account migration between organizations
- Verifying entitlement capacity in target org
- Running post-migration verification checks

DO NOT USE when:
- Auditing IAM within a single account (use cf_onboarding_readiness_check)

TRIGGER PATTERNS: "org migration", "account migration", "organization move", "tenant migration"`,
};
