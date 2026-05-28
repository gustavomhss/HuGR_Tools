// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_access_architecture_landscape" as const,
  description: `Maps the full Zero Trust Access configuration landscape: apps, IdPs, policies, and zone bindings.

USE this tool when:
- Auditing Zero Trust Access application and IdP configurations
- Planning IdP migration and assessing application impact
- Reviewing Access architecture for onboarding or compliance

DO NOT USE when:
- Managing Gateway DNS/HTTP policies (use cf_gateway_rule_audit)
- Investigating device posture issues (use cf_device_posture_triage)

TRIGGER PATTERNS: "Zero Trust", "Access apps", "IdP migration", "access architecture", "SSO landscape"`,
};
