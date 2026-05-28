// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_rfi_scoping" as const,
  description: `Scopes a Cloudforce One Request for Information (RFI) by checking existing intel events and open requests.

USE this tool when:
- Preparing an intelligence request for a threat actor
- Checking if similar RFIs already exist
- Scoping a new RFI with industry context

DO NOT USE when:
- Investigating specific campaign IOCs (use cf_campaign_ioc_investigation)

TRIGGER PATTERNS: "RFI", "intelligence request", "Cloudforce One RFI", "threat actor", "PIR"`,
};
