// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_waiting_room_readiness" as const,
  description: `Validates Waiting Room readiness: configuration audit, scheduling conflict detection, and event overlap check.

USE this tool when:
- Planning a flash sale or high-traffic event
- Checking Waiting Room configuration before release
- Detecting scheduling conflicts with existing events

DO NOT USE when:
- Investigating load balancer pool issues (use cf_incident_triage)

TRIGGER PATTERNS: "Waiting Room", "flash sale", "queue readiness", "event scheduling", "traffic queue"`,
};
