// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_alert_policy_audit" as const,
  description: `Audits notification policies, delivery destinations, and alert history across accounts to detect silent failures and coverage gaps.

USE this tool when:
- Verifying alert policies cover critical event types
- Detecting broken webhook/PagerDuty destinations
- Auditing alerting coverage across multiple accounts

DO NOT USE when:
- Investigating a specific firing alert (use cf_sre_alert_investigation)

TRIGGER PATTERNS: "alert policy", "notification audit", "alert coverage", "silent failure", "PagerDuty webhook"`,
};
