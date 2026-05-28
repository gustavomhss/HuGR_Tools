// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_broadcast_diagnosis" as const,
  description: `Diagnoses a failing Cloudflare Stream live input by retrieving config, connection status, and associated video details.

USE this tool when:
- A live stream broadcast is failing or degraded
- Investigating live input connection or encoding issues

DO NOT USE when:
- Planning a new livestream event (use cf_livestream_readiness)

TRIGGER PATTERNS: "live stream", "broadcast failure", "Stream diagnosis", "live input", "RTMP issue"`,
};
