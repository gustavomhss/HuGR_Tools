// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_tenant_hostname_readiness" as const,
  description: `Checks SaaS tenant custom hostname readiness: conflict detection, SSL provisioning, and fallback origin status.

USE this tool when:
- Onboarding a new tenant custom hostname
- Checking for hostname conflicts before provisioning
- Verifying SSL readiness for a tenant domain

DO NOT USE when:
- Diagnosing SSL validation failures (use cf_ssl_validation_diagnosis)

TRIGGER PATTERNS: "tenant hostname", "custom hostname", "SaaS hostname", "hostname readiness", "tenant onboarding"`,
};
