// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_credential_rotation_audit" as const,
  description: `Audits credential/deploy-token usage across build configs, secret stores, and Pages projects for rotation planning.

USE this tool when:
- Planning credential or deploy token rotation
- Finding all dependencies on a specific credential
- Auditing secret store usage across projects

DO NOT USE when:
- Investigating leaked credentials in traffic (use cf_credential_leak_assessment)

TRIGGER PATTERNS: "credential rotation", "deploy token", "secret store", "rotation audit", "token dependency"`,
};
