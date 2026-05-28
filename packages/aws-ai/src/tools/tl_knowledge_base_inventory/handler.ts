import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsAiProvider } from "../../adapter/client.js";
import type { KnowledgeBaseInventoryParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { ListKnowledgeBasesCommand } from "@aws-sdk/client-bedrock-agent";

export const knowledgeBaseInventoryHandler = async (rawParams: KnowledgeBaseInventoryParams, ctx: ToolContext<AwsAiProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as KnowledgeBaseInventoryParams;
  const limit = params.limit ?? 20;

  const response = await ctx.provider.bedrockAgent.send(new ListKnowledgeBasesCommand({ maxResults: Math.min(limit, 100) }));
  const kbs = response.knowledgeBaseSummaries ?? [];

  if (kbs.length === 0) {
    throw noDataError("knowledge bases", "Bedrock Agent");
  }

  const sections: string[] = [];
  sections.push(`## Knowledge Base Inventory (${kbs.length})`);
  sections.push("");

  const headers = ["KBId", "Name", "Status", "Description", "UpdatedAt"];
  const rows = kbs.map(kb => ({
    KBId: sanitizeForOutput(kb.knowledgeBaseId ?? ""),
    Name: sanitizeForOutput(kb.name ?? ""),
    Status: sanitizeForOutput(kb.status ?? ""),
    Description: sanitizeForOutput(kb.description ?? "").slice(0, 60),
    UpdatedAt: sanitizeForOutput(kb.updatedAt?.toISOString().slice(0, 10) ?? ""),
  }));
  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, kbs.length, rows.length, 0);

  return {
    content: trimmed,
    hints: [
      "Knowledge bases enable RAG (Retrieval-Augmented Generation) with Bedrock models",
      "Use tl_model_catalog to see which models support knowledge base integration",
    ],
    pagination,
  };
};
