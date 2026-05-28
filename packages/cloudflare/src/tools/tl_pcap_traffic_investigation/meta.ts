// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_pcap_traffic_investigation" as const,
  description: `Investigates Magic Transit traffic using GRE tunnel inventory, site connector mapping, and PCAP capture details.

USE this tool when:
- Analyzing Magic Transit traffic patterns
- Reviewing PCAP captures for traffic investigation
- Correlating tunnel data with site connectors

DO NOT USE when:
- Investigating tunnel failures (use cf_emergency_network_triage)

TRIGGER PATTERNS: "PCAP", "traffic investigation", "Magic Transit traffic", "packet capture", "GRE traffic"`,
};
