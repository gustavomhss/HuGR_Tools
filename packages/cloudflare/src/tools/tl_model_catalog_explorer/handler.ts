import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type {
  ModelCatalogExplorerParams,
  ModelResult,
  FinetuneResult,
  EnrichedModel,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchWorkersAiModels(
  ctx: ToolContext<CloudflareClient>,
  params: ModelCatalogExplorerParams,
): Promise<CloudflareResponse<ModelResult[]>> {
  const queryParams: Record<string, string> = {};
  if (params.task_type) queryParams["task"] = params.task_type;
  if (params.search) queryParams["search"] = params.search;
  if (params.author) queryParams["author"] = params.author;
  if (params.hide_experimental) queryParams["hide_experimental"] = "true";
  queryParams["per_page"] = String(params.per_page ?? 50);
  queryParams["page"] = String(params.page ?? 1);

  return ctx.provider.get<ModelResult[]>(
    `/accounts/${params.account_id}/ai/models/search`,
    queryParams,
  );
}

async function fetchFinetunes(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<FinetuneResult[]>> {
  return ctx.provider.get<FinetuneResult[]>(
    `/accounts/${accountId}/ai/finetunes`,
  );
}

// ─── Derive / Compute helpers ─────────────────────────────────────

function deriveAuthor(modelName: string): string {
  const parts = modelName.split("/");
  return parts.length >= 2 ? (parts[1] ?? modelName) : modelName;
}

// ─── Handler ──────────────────────────────────────────────────────

export const modelCatalogExplorerHandler = async (
  rawParams: ModelCatalogExplorerParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as ModelCatalogExplorerParams;

  // ── Step 1: Fetch (parallel, graceful degradation for finetunes) ──
  const [modelsResult, finetunesResult] = await Promise.allSettled([
    fetchWorkersAiModels(ctx, params),
    fetchFinetunes(ctx, params.account_id),
  ]);

  if (modelsResult.status === "rejected") {
    throw modelsResult.reason as Error;
  }

  const models: ModelResult[] = modelsResult.value.result ?? [];

  const c2Failed = finetunesResult.status === "rejected";
  const finetunes: FinetuneResult[] = c2Failed
    ? []
    : (finetunesResult.value.result ?? []);

  // ── Step 2: Transform ───────────────────────────────────────
  // Enrich: attach matching finetunes to each model
  const enrichedModels: EnrichedModel[] = models.map((model) => ({
    ...model,
    finetunes: finetunes.filter((ft) => ft.model === model.name),
  }));

  // Sort by task.name ASC, then model.name ASC
  const sortedModels = [...enrichedModels].sort((a, b) => {
    const taskComp = a.task.name.toLowerCase().localeCompare(b.task.name.toLowerCase());
    if (taskComp !== 0) return taskComp;
    return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
  });

  // Aggregate summary
  const totalModels = sortedModels.length;
  const taskGroups = new Set(sortedModels.map((m) => m.task.name)).size;
  const finetunedCount = sortedModels.filter((m) => m.finetunes.length > 0).length;
  const taskFilter = params.task_type ? ` for task ${params.task_type}` : "";

  // ── Step 3: Format output ───────────────────────────────────
  const maxResults = getMaxResults("concise");

  // Build model rows as Record<string, string> — keys match CSV headers
  const modelHeaders = ["Model Name", "Task", "Author/Vendor", "Description", "Fine-tune Jobs"];
  const modelRows: Record<string, string>[] = sortedModels.slice(0, maxResults).map((m) => ({
    "Model Name": m.name,
    "Task": m.task.name,
    "Author/Vendor": deriveAuthor(m.name),
    "Description": m.description,
    "Fine-tune Jobs": String(m.finetunes.length),
  }));

  const finetuneHeaders = ["Job ID", "Base Model", "Job Name", "Description", "Created At", "Modified At"];
  const finetuneRows: Record<string, string>[] = finetunes.map((ft) => ({
    "Job ID": ft.id,
    "Base Model": ft.model,
    "Job Name": ft.name,
    "Description": ft.description,
    "Created At": ft.created_at,
    "Modified At": ft.modified_at,
  }));

  const contextLine = `Showing ${totalModels} models across ${taskGroups} task types for account ${params.account_id}${taskFilter}`;

  const sections: string[] = [contextLine];
  if (modelRows.length > 0) sections.push(`## Model Catalog\n${formatCSV(modelHeaders, modelRows)}`);
  if (finetuneRows.length > 0) sections.push(`## Fine-tune Details\n${formatCSV(finetuneHeaders, finetuneRows)}`);

  const content = sections.join("\n\n");

  const budget = getTokenBudget("concise", ctx.env);
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, totalModels, modelRows.length, 0,
  );

  // ── Step 4: Hints ───────────────────────────────────────────
  const hints: string[] = [
    "Model names include a vendor prefix (e.g., @cf/meta/llama-3.3-70b-instruct-fp8-fast).",
    "Available task types include: Text Generation, Text Embeddings, Image Classification, ASR, Translation.",
    "Fine-tune jobs are scoped to the account and reference the base model name.",
    "Set hide_experimental=true for production model selection.",
  ];

  if (finetunedCount > 0) {
    hints.push(`${finetunedCount} models have associated fine-tuning jobs.`);
  }
  if (totalModels === 0 && params.task_type != null) {
    hints.push(`No models found for task type '${params.task_type}'. Check spelling or omit task_type.`);
  }
  if (totalModels > 0 && totalModels === params.per_page) {
    hints.push(`Results may be truncated. Use page=${params.page + 1} for more.`);
  }
  if (c2Failed) {
    hints.push("Fine-tuning data unavailable — finetunes endpoint returned an error.");
  }

  return { content: trimmed, hints, pagination };
};
