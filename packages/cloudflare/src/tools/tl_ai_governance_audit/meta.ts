// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_ai_governance_audit" as const,
  description: `Audits MCP portal configurations, server bindings, and optionally traces unauthorized changes via audit logs.

USE this tool when:
- Reviewing AI agent access controls and MCP portal configurations
- Detecting configuration drift in MCP server bindings
- Auditing unauthorized MCP changes with attribution timeline

DO NOT USE when:
- Managing AI Gateway cost or quality (use cf_gateway_operations_audit)

TRIGGER PATTERNS: "MCP portal", "AI governance", "MCP audit", "AI agent access", "MCP server drift"`,
};
