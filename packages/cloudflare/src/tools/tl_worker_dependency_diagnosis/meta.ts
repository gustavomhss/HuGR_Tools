// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_worker_dependency_diagnosis" as const,
  description: `Diagnoses a failing Worker script: error analytics, binding dependencies, deployment correlation, and tail log analysis.

USE this tool when:
- Worker script started throwing errors
- Correlating Worker errors with recent deployments
- Diagnosing binding dependency failures

DO NOT USE when:
- Checking deployment readiness (use cf_deployment_readiness_check)

TRIGGER PATTERNS: "Worker error", "Worker diagnosis", "script failure", "Worker binding", "deployment correlation"`,
};
