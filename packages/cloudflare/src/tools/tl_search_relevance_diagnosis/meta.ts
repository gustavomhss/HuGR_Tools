// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_search_relevance_diagnosis" as const,
  description: `Diagnoses search relevance issues: AiSearch vs Vectorize result comparison with similarity score analysis.

USE this tool when:
- AiSearch returning irrelevant results for specific queries
- Comparing AiSearch and Vectorize retrieval quality
- Diagnosing embedding similarity score gaps

DO NOT USE when:
- Monitoring RAG deployment health (use cf_rag_deployment_monitor)

TRIGGER PATTERNS: "search relevance", "poor search results", "relevance diagnosis", "similarity scores"`,
};
