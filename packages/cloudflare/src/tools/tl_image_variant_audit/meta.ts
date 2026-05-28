// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_image_variant_audit" as const,
  description: `Audits Cloudflare Images variant inventory, detects naming conflicts, and validates proposed dimensions.

USE this tool when:
- Planning new image variant additions
- Checking for variant naming conflicts
- Auditing existing variant dimension coverage

DO NOT USE when:
- Analyzing video storage usage (use cf_storage_usage_analysis)

TRIGGER PATTERNS: "image variant", "Images audit", "variant conflict", "image dimensions", "variant naming"`,
};
