// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_extraction_method_evaluation" as const,
  description: `Evaluates Browser Rendering extraction methods (markdown, text, screenshot, JSON) against a sample URL with capacity check.

USE this tool when:
- Choosing the best extraction method for a content source
- Comparing extraction quality across methods
- Verifying Browser Rendering capacity for new workload

DO NOT USE when:
- Diagnosing failing crawl jobs (use cf_crawl_failure_diagnosis)

TRIGGER PATTERNS: "Browser Rendering", "content extraction", "extraction method", "web scraping", "page extraction"`,
};
