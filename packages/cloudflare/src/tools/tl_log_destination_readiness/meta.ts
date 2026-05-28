// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_log_destination_readiness" as const,
  description: `Validates Logpush destination readiness: dataset support, existing job conflicts, and field availability.

USE this tool when:
- Setting up a new Logpush destination
- Checking for existing job conflicts on a dataset
- Verifying available log fields for a dataset

DO NOT USE when:
- Investigating alert delivery issues (use cf_sre_alert_investigation)

TRIGGER PATTERNS: "Logpush", "log destination", "log pipeline", "Logpush setup", "log delivery"`,
};
