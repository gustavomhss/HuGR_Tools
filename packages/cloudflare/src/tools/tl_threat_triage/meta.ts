// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_threat_triage" as const,
  description: `Triages a suspicious email: message analysis, URL scanning, and sender domain WHOIS enrichment.

USE this tool when:
- Email security flagged a suspicious message
- Investigating phishing email with suspicious URLs
- Enriching sender domain with WHOIS intelligence

DO NOT USE when:
- Investigating brand impersonation domains (use cf_phishing_takedown)

TRIGGER PATTERNS: "email threat", "suspicious email", "email triage", "phishing email", "email security"`,
};
