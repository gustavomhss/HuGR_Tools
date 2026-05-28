// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_batch_intelligence_enrichment" as const,
  description: `Enriches batches of IP/domain IOCs via threat intel APIs or analyzes brand protection alerts for false positive patterns.

USE this tool when:
- Enriching a list of IPs/domains from a SIEM export
- Reviewing brand protection alerts for false positive trends

DO NOT USE when:
- Investigating a single phishing domain (use cf_phishing_takedown)
- Investigating a specific threat campaign (use cf_campaign_ioc_investigation)

TRIGGER PATTERNS: "IOC enrichment", "batch intelligence", "brand monitoring", "threat indicators", "IP reputation"`,
};
