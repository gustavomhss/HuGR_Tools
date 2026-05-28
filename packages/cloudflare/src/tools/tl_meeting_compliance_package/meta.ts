// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_meeting_compliance_package" as const,
  description: `Assembles a compliance package for a RealtimeKit meeting session: participants, duration, and session metadata.

USE this tool when:
- Generating compliance records for a completed meeting
- Auditing meeting participation for regulatory needs

DO NOT USE when:
- Triaging an active meeting with disconnections (use cf_meeting_incident_triage)

TRIGGER PATTERNS: "meeting compliance", "session audit", "meeting record", "compliance package"`,
};
