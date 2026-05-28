// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_prefix_onboarding_readiness" as const,
  description: `Validates BYOIP prefix onboarding: CIDR conflict detection, available services, and delegation status.

USE this tool when:
- Onboarding a new IP prefix to Cloudflare
- Checking for CIDR conflicts with existing prefixes
- Verifying prefix delegation and service binding

DO NOT USE when:
- Auditing existing address map assignments (use cf_address_map_audit)

TRIGGER PATTERNS: "BYOIP onboarding", "prefix onboarding", "CIDR conflict", "IP prefix", "bring your own IP"`,
};
