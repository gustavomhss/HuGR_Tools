// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_connectivity_investigation" as const,
  description: `Investigates WARP connectivity issues: latency degradation analysis or mass disconnection event diagnosis.

USE this tool when:
- WARP clients report latency spikes in a region
- Mass WARP disconnection event detected
- Correlating DEX test results with tunnel health

DO NOT USE when:
- Investigating device enrollment issues (use cf_enrollment_investigation)

TRIGGER PATTERNS: "WARP connectivity", "latency degradation", "mass disconnect", "DEX test", "tunnel health"`,
};
