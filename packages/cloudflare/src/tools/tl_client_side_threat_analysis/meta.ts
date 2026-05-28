// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_client_side_threat_analysis" as const,
  description: `Analyzes a suspicious client-side script detected by PageShield: script details, connections, and cookies.

USE this tool when:
- PageShield flagged a suspicious third-party script
- Investigating Magecart-style client-side attacks
- Reviewing script behavior on sensitive pages

DO NOT USE when:
- Investigating server-side WAF events (use cf_waf_incident_triage)

TRIGGER PATTERNS: "PageShield", "client-side script", "Magecart", "suspicious script", "third-party script"`,
};
