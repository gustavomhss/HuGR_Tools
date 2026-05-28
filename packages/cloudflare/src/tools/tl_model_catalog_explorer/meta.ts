// Auto-distributed from src/tools/descriptions.ts on 2026-05-28.
// One file per tool — eliminates the 1016-LOC god-dict; see docs/architecture/MIGRATION_PLAYBOOK.md.

export const meta = {
  name: "cf_model_catalog_explorer" as const,
  description: `Searches and lists Workers AI models with filtering by task type, author, and keyword. Includes fine-tune job info.

USE this tool when:
- Finding available AI models for a specific task
- Comparing Workers AI model options
- Checking fine-tune job status for models

DO NOT USE when:
- Running inference on a model (this only lists models)
- Checking AI Gateway logs (use cf_gateway_operations_audit)

TRIGGER PATTERNS: "AI models", "Workers AI", "model catalog", "fine-tune", "text generation models"`,
};
