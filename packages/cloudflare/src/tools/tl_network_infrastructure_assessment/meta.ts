// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_network_infrastructure_assessment" as const,
  description: `Assesses network infrastructure: branch onboarding readiness or tunnel failover redundancy analysis.

USE this tool when:
- Evaluating infrastructure for new branch office
- Assessing tunnel redundancy and failover gaps
- Planning network expansion with WARP and tunnels

DO NOT USE when:
- Investigating active tunnel failures (use cf_emergency_network_triage)

TRIGGER PATTERNS: "branch onboarding", "tunnel failover", "network assessment", "infrastructure readiness"`,
};
