// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_fleet_version_compliance" as const,
  description: `Checks WARP fleet version compliance against a minimum version and generates an enforcement plan.

USE this tool when:
- Enforcing minimum WARP client version across fleet
- Assessing compliance rate by OS or version
- Planning WARP client upgrade rollout

DO NOT USE when:
- Investigating device posture rule failures (use cf_device_posture_triage)

TRIGGER PATTERNS: "WARP version", "fleet compliance", "client version", "version enforcement", "WARP upgrade"`,
};
