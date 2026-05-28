// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_address_map_audit" as const,
  description: `Audits Cloudflare Address Maps for prefix inventory reconciliation, membership gaps, and configuration drift.

USE this tool when:
- Validating BYOIP address map assignments and membership
- Auditing prefix-to-zone/account bindings for correctness

DO NOT USE when:
- Onboarding new BYOIP prefixes (use cf_prefix_onboarding_readiness)

TRIGGER PATTERNS: "address map", "IP address mapping", "prefix audit", "BYOIP membership"`,
};
