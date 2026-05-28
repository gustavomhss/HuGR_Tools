// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_waf_incident_triage" as const,
  description: `Emergency WAF triage: collects all rulesets, custom rules, managed rules, and rate limits for rapid response.

USE this tool when:
- Active attack requiring immediate WAF assessment
- Emergency lockdown needing full rule inventory
- Rapid WAF configuration snapshot during incident

DO NOT USE when:
- Investigating specific managed WAF rules (use cf_waf_rule_investigation)

TRIGGER PATTERNS: "WAF incident", "active attack", "emergency lockdown", "WAF triage", "WAF rules"`,
};
