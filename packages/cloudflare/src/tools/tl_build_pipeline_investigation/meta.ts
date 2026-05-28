// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_build_pipeline_investigation" as const,
  description: `Investigates Cloudflare Pages build failures by analyzing recent builds, deployment configs, and failure patterns.

USE this tool when:
- Pages project builds are failing repeatedly
- Comparing successful vs failed build configurations
- Identifying build failure root causes

DO NOT USE when:
- Checking Worker deployment bindings (use cf_deployment_readiness_check)

TRIGGER PATTERNS: "Pages build", "build failure", "deploy failed", "build pipeline", "Pages project"`,
};
