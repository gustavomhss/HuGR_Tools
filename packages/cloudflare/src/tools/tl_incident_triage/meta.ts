// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_incident_triage" as const,
  description: `Triages load balancer incidents: pool failovers with health check analysis or traffic surge with queue diagnostics.

USE this tool when:
- Load balancer pool failover alert fired
- Traffic surge overwhelming origin pools
- Investigating origin health check failures

DO NOT USE when:
- Auditing pool topology pre-deployment (use cf_pool_topology_audit)

TRIGGER PATTERNS: "load balancer", "pool failover", "origin health", "traffic surge", "LB incident"`,
};
