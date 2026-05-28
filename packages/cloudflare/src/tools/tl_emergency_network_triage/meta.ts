// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_emergency_network_triage" as const,
  description: `Emergency triage for Magic Transit/WAN: tunnel failures, DDoS false positives, or BGP abuse investigations.

USE this tool when:
- IPsec/GRE tunnel down alert fires
- DDoS mitigation is causing false positive blocks
- BGP abuse detected on Magic Transit prefixes

DO NOT USE when:
- Investigating WARP client connectivity (use cf_connectivity_investigation)

TRIGGER PATTERNS: "tunnel failure", "Magic Transit", "DDoS false positive", "GRE tunnel", "IPsec tunnel"`,
};
