// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_onboarding_readiness_check" as const,
  description: `Assesses IAM configuration readiness: roles, permission groups, resource groups, and member inventory.

USE this tool when:
- Preparing account for new team member onboarding
- Auditing IAM roles and permission structure
- Reviewing resource group configurations

DO NOT USE when:
- Migrating accounts between orgs (use cf_org_migration_assessment)

TRIGGER PATTERNS: "IAM audit", "onboarding readiness", "permission groups", "role inventory", "member access"`,
};
