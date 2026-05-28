// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_weekly_threat_landscape" as const,
  description: `Generates a weekly threat landscape report: DDoS trends, top attacked targets, BGP anomalies, and geographic/industry breakdown.

USE this tool when:
- Preparing weekly security briefing
- Reviewing DDoS attack trends and patterns
- Analyzing threat landscape by region or industry

DO NOT USE when:
- Investigating a specific threat campaign (use cf_campaign_ioc_investigation)

TRIGGER PATTERNS: "threat landscape", "weekly report", "DDoS trends", "attack trends", "threat briefing"`,
};
