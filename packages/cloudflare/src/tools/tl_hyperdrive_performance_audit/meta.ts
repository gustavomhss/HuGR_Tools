// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_hyperdrive_performance_audit" as const,
  description: `Audits Hyperdrive connection pool configuration and compares latency against D1 baseline.

USE this tool when:
- Hyperdrive database queries are slow
- Comparing Hyperdrive vs D1 query performance
- Reviewing Hyperdrive connection pool settings

DO NOT USE when:
- Investigating D1 database incidents (use cf_platform_incident_triage)

TRIGGER PATTERNS: "Hyperdrive", "connection pool", "database latency", "Hyperdrive performance"`,
};
