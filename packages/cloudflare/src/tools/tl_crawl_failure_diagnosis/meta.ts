// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_crawl_failure_diagnosis" as const,
  description: `Diagnoses web crawl failures by comparing failed vs successful job configurations and error patterns.

USE this tool when:
- A Browser Rendering crawl job started failing
- Comparing failed and successful crawl configs
- Investigating crawl error rate spikes

DO NOT USE when:
- Evaluating extraction methods for a new URL (use cf_extraction_method_evaluation)

TRIGGER PATTERNS: "crawl failure", "crawl job", "Browser Rendering error", "crawl diagnosis"`,
};
