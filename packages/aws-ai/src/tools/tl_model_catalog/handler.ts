import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsAiProvider } from "../../adapter/client.js";
import type { ModelCatalogParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { ListFoundationModelsCommand } from "@aws-sdk/client-bedrock";

export const modelCatalogHandler = async (rawParams: ModelCatalogParams, ctx: ToolContext<AwsAiProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as ModelCatalogParams;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const input: any = {};
  if (params.provider_filter) input.byProvider = params.provider_filter;
  if (params.output_modality) input.byOutputModality = params.output_modality;

  const response = await ctx.provider.bedrock.send(new ListFoundationModelsCommand(input));

  let models = response.modelSummaries ?? [];
  if (models.length === 0) {
    throw noDataError("foundation models", "Bedrock catalog");
  }

  // Provider distribution
  const providerCounts: Record<string, number> = {};
  const modalityCounts: Record<string, number> = {};
  for (const m of models) {
    const provider = m.providerName ?? "Unknown";
    providerCounts[provider] = (providerCounts[provider] ?? 0) + 1;
    for (const mod of m.outputModalities ?? []) {
      modalityCounts[mod] = (modalityCounts[mod] ?? 0) + 1;
    }
  }

  const sections: string[] = [];
  sections.push(`## Bedrock Model Catalog (${models.length} models)`);
  sections.push("");

  sections.push("Provider Distribution:");
  for (const [p, c] of Object.entries(providerCounts).sort((a, b) => b[1] - a[1])) {
    sections.push(`  ${p}: ${c}`);
  }
  sections.push("");

  sections.push("Output Modality Distribution:");
  for (const [m, c] of Object.entries(modalityCounts).sort((a, b) => b[1] - a[1])) {
    sections.push(`  ${m}: ${c}`);
  }
  sections.push("");

  const maxResults = getMaxResults("concise");
  const shown = models.slice(0, maxResults);

  const headers = ["ModelId", "Name", "Provider", "InputModalities", "OutputModalities", "Customizable"];
  const rows = shown.map(m => ({
    ModelId: sanitizeForOutput(m.modelId ?? ""),
    Name: sanitizeForOutput(m.modelName ?? ""),
    Provider: sanitizeForOutput(m.providerName ?? ""),
    InputModalities: (m.inputModalities ?? []).join("+"),
    OutputModalities: (m.outputModalities ?? []).join("+"),
    Customizable: (m.customizationsSupported ?? []).length > 0 ? "Yes" : "No",
  }));
  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, models.length, shown.length, 0);

  return {
    content: trimmed,
    hints: [
      "Use tl_custom_model_inventory to see fine-tuned models",
      "Use tl_guardrail_audit to check guardrails applied to models",
      "Use tl_provisioned_throughput_status to see provisioned capacity",
    ],
    pagination,
  };
};
