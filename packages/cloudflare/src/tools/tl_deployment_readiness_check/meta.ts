// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_deployment_readiness_check" as const,
  description: `Validates Worker/Pages deployment readiness: KV/D1/R2/Secrets bindings, Durable Objects, or CI/CD config.

USE this tool when:
- Pre-flight checking a Worker deployment for binding correctness
- Verifying Durable Objects namespace setup
- Validating Pages CI/CD trigger configuration

DO NOT USE when:
- Investigating Pages build failures (use cf_build_pipeline_investigation)

TRIGGER PATTERNS: "deployment readiness", "binding check", "Durable Objects", "KV binding", "D1 binding"`,
};
