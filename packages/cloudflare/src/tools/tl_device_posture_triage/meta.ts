// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_device_posture_triage" as const,
  description: `Triages a device posture rule failure: fetches rule config, identifies affected devices, and checks posture status.

USE this tool when:
- A posture rule alert fired and needs investigation
- Identifying devices failing a specific posture check
- Reviewing posture rule configuration and affected scope

DO NOT USE when:
- Investigating WARP connectivity issues (use cf_connectivity_investigation)

TRIGGER PATTERNS: "device posture", "posture rule", "posture failure", "device compliance", "endpoint posture"`,
};
