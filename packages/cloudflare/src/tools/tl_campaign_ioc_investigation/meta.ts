// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_campaign_ioc_investigation" as const,
  description: `Investigates a Cloudforce One threat campaign event, extracting and enriching IOCs with intel context.

USE this tool when:
- Drilling into a specific threat campaign from Cloudforce One
- Extracting and enriching IOCs from a campaign event

DO NOT USE when:
- Batch-enriching IOCs from external sources (use cf_batch_intelligence_enrichment)

TRIGGER PATTERNS: "threat campaign", "Cloudforce One", "campaign IOC", "campaign event", "threat intel"`,
};
