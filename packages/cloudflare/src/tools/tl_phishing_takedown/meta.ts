// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_phishing_takedown" as const,
  description: `Investigates a brand protection alert for phishing takedown: domain intel, URL scan, and evidence assembly.

USE this tool when:
- Brand protection flagged a typosquatting domain
- Assembling evidence for a phishing takedown request
- Investigating suspicious domains impersonating your brand

DO NOT USE when:
- Batch-enriching IOCs (use cf_batch_intelligence_enrichment)

TRIGGER PATTERNS: "phishing takedown", "brand protection", "typosquatting", "phishing domain"`,
};
