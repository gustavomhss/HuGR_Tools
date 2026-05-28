// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_enrollment_investigation" as const,
  description: `Investigates WARP device enrollments: registration details, enrollment window analysis, and audit log correlation.

USE this tool when:
- Suspicious device enrollment detected
- Auditing enrollments within a time window
- Tracing enrollment source by IP address

DO NOT USE when:
- Investigating device posture failures (use cf_device_posture_triage)

TRIGGER PATTERNS: "WARP enrollment", "device registration", "enrollment audit", "suspicious enrollment"`,
};
