// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_vector_index_audit" as const,
  description: `Audits all Vectorize indexes in an account: configuration, dimension analysis, and AiSearch binding coverage.

USE this tool when:
- Auditing all vector indexes for deprecated configurations
- Reviewing Vectorize-to-AiSearch binding coverage
- Identifying indexes with deprecated embedding dimensions

DO NOT USE when:
- Checking a single index readiness (use cf_embedding_readiness_check)

TRIGGER PATTERNS: "vector index audit", "Vectorize audit", "index inventory", "embedding dimensions"`,
};
