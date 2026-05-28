// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_embedding_readiness_check" as const,
  description: `Validates Vectorize index readiness: compatible AI models, index stats, and optional similarity query test.

USE this tool when:
- Pre-flight checking a Vectorize index before RAG deployment
- Verifying embedding model compatibility with an index
- Running a test similarity query for retrieval validation

DO NOT USE when:
- Auditing multiple vector indexes (use cf_vector_index_audit)

TRIGGER PATTERNS: "Vectorize", "embedding readiness", "vector index", "similarity query", "RAG readiness"`,
};
