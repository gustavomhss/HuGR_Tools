// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_ssl_validation_diagnosis" as const,
  description: `Diagnoses SSL certificate validation failures for custom hostnames: DCV status, settings, and blockers.

USE this tool when:
- Custom hostname SSL stuck in pending validation
- Diagnosing DCV (Domain Control Validation) failures
- Investigating systematic SSL provisioning issues

DO NOT USE when:
- Auditing TLS certificates at account level (use cf_security_posture_audit)

TRIGGER PATTERNS: "SSL validation", "custom hostname SSL", "DCV failure", "certificate pending", "SSL diagnosis"`,
};
