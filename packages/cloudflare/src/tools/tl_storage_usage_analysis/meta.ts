// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_storage_usage_analysis" as const,
  description: `Analyzes Cloudflare Stream video storage usage: inventory, storage breakdown by creator, and date filtering.

USE this tool when:
- Auditing video storage usage and costs
- Identifying high-storage creators
- Reviewing video inventory by date range

DO NOT USE when:
- Auditing image variants (use cf_image_variant_audit)

TRIGGER PATTERNS: "video storage", "Stream usage", "storage analysis", "video inventory", "creator storage"`,
};
