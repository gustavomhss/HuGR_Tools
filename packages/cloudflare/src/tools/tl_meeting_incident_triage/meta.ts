// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_meeting_incident_triage" as const,
  description: `Triages active meeting disconnections: participant status, session diagnostics, and reconnection analysis.

USE this tool when:
- Participants disconnecting from an active meeting
- Investigating meeting quality degradation
- Analyzing participant connection failures

DO NOT USE when:
- Generating post-meeting compliance records (use cf_meeting_compliance_package)

TRIGGER PATTERNS: "meeting disconnect", "meeting incident", "participant drop", "meeting triage"`,
};
