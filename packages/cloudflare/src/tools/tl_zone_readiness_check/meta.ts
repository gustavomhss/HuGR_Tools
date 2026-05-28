// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_zone_readiness_check" as const,
  description: `Validates zone onboarding readiness: activation status, SSL mode, required DNS records, and security settings.

USE this tool when:
- Verifying a newly added zone is correctly configured
- Checking required DNS records exist after onboarding
- Validating zone SSL and security baseline

DO NOT USE when:
- Migrating DNS records between providers (use cf_dns_migration_validation)

TRIGGER PATTERNS: "zone readiness", "zone onboarding", "zone check", "new zone", "zone activation"`,
};
