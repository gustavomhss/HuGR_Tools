// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_spectrum_proxy_audit" as const,
  description: `Audits Spectrum proxy readiness: port conflict detection, protocol validation, and reference app comparison.

USE this tool when:
- Planning a new Spectrum application deployment
- Checking for TCP/UDP port conflicts
- Reviewing existing Spectrum app configurations

DO NOT USE when:
- Investigating load balancer pool issues (use cf_pool_topology_audit)

TRIGGER PATTERNS: "Spectrum", "TCP proxy", "UDP proxy", "port conflict", "Spectrum audit"`,
};
