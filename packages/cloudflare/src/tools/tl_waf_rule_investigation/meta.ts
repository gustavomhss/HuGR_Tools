// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_waf_rule_investigation" as const,
  description: `Investigates managed WAF rule groups and individual rule configurations for a zone's WAF packages.

USE this tool when:
- Investigating false positives from managed WAF rules
- Reviewing WAF rule group configurations
- Checking managed rule sensitivity levels

DO NOT USE when:
- Responding to an active attack (use cf_waf_incident_triage)

TRIGGER PATTERNS: "WAF rules", "managed rules", "WAF false positive", "rule investigation", "WAF package"`,
};
