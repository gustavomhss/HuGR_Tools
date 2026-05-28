// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_rag_deployment_monitor" as const,
  description: `Monitors an AiSearch RAG deployment: instance config, indexing jobs, source status, and test query validation.

USE this tool when:
- Verifying AiSearch RAG deployment health
- Checking indexing job completion status
- Running test queries against a RAG instance

DO NOT USE when:
- Diagnosing search relevance issues (use cf_search_relevance_diagnosis)

TRIGGER PATTERNS: "AiSearch", "RAG deployment", "indexing jobs", "RAG monitor", "AiSearch health"`,
};
