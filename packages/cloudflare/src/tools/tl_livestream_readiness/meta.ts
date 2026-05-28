// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_livestream_readiness" as const,
  description: `Assesses RealtimeKit livestream readiness: app config, presets, webhooks, and coordination checklist.

USE this tool when:
- Planning a livestream event on RealtimeKit
- Validating preset and webhook configurations
- Generating AV team coordination checklist

DO NOT USE when:
- Diagnosing live broadcast failures (use cf_broadcast_diagnosis)

TRIGGER PATTERNS: "livestream", "RealtimeKit", "livestream readiness", "event streaming", "RTMP"`,
};
