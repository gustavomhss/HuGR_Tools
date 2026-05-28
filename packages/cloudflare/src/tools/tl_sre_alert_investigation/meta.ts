// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_sre_alert_investigation" as const,
  description: `Investigates a firing SRE alert: policy config, delivery history, zone health, and logpush pipeline status.

USE this tool when:
- An alert fired and needs root cause analysis
- Checking alert delivery history for gaps
- Correlating alerts with zone health and log delivery

DO NOT USE when:
- Auditing alert policies across accounts (use cf_alert_policy_audit)

TRIGGER PATTERNS: "SRE alert", "alert investigation", "notification policy", "alert firing", "log pipeline"`,
};
