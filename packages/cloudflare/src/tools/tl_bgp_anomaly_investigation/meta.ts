// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_bgp_anomaly_investigation" as const,
  description: `Investigates BGP routing anomalies for an ASN: route leaks, hijacks, peer changes, and prefix impact.

USE this tool when:
- Investigating BGP route leak or hijack alerts
- Assessing transit provider routing stability
- Checking if org prefixes are affected by BGP anomalies

DO NOT USE when:
- Investigating Magic Transit tunnel failures (use cf_emergency_network_triage)

TRIGGER PATTERNS: "BGP anomaly", "route leak", "route hijack", "ASN investigation", "BGP routing"`,
};
