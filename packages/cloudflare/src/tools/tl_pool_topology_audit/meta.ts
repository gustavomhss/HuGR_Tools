// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_pool_topology_audit" as const,
  description: `Audits load balancer pool topology: origin health, pool configuration, health check settings, and naming conflicts.

USE this tool when:
- Pre-deployment verification of LB pool changes
- Auditing origin pool health and configuration
- Checking for pool naming conflicts

DO NOT USE when:
- Investigating active LB failover (use cf_incident_triage)

TRIGGER PATTERNS: "pool topology", "load balancer audit", "origin pool", "health check audit", "LB pool"`,
};
