// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_bot_defense_tuning" as const,
  description: `Retrieves bot management config, WAF bot rules, and Turnstile widget settings for tuning recommendations.

USE this tool when:
- Tuning bot management score thresholds
- Reviewing Turnstile widget configuration
- Auditing bot defense rule coverage

DO NOT USE when:
- Investigating active WAF attacks (use cf_waf_incident_triage)

TRIGGER PATTERNS: "bot management", "Turnstile", "bot defense", "bot score", "bot tuning"`,
};
