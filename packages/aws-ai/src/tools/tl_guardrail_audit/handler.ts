import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsAiProvider } from "../../adapter/client.js";
import type { GuardrailAuditParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { ListGuardrailsCommand, GetGuardrailCommand } from "@aws-sdk/client-bedrock";

export const guardrailAuditHandler = async (rawParams: GuardrailAuditParams, ctx: ToolContext<AwsAiProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as GuardrailAuditParams;
  const limit = params.limit ?? 20;

  const response = await ctx.provider.bedrock.send(new ListGuardrailsCommand({ maxResults: Math.min(limit, 100) }));
  const guardrails = response.guardrails ?? [];

  if (guardrails.length === 0) {
    throw noDataError("guardrails", "Bedrock");
  }

  // Fetch details for first 5
  const detailed = await Promise.allSettled(
    guardrails.slice(0, 5).map(g =>
      ctx.provider.bedrock.send(new GetGuardrailCommand({ guardrailIdentifier: g.id!, guardrailVersion: "DRAFT" }))
    ),
  );

  const sections: string[] = [];
  sections.push(`## Bedrock Guardrail Audit (${guardrails.length} guardrails)`);
  sections.push("");

  const headers = ["GuardrailId", "Name", "Status", "Version", "UpdatedAt"];
  const rows = guardrails.map(g => ({
    GuardrailId: sanitizeForOutput(g.id ?? ""),
    Name: sanitizeForOutput(g.name ?? ""),
    Status: sanitizeForOutput(g.status ?? ""),
    Version: sanitizeForOutput(g.version ?? ""),
    UpdatedAt: sanitizeForOutput(g.updatedAt?.toISOString().slice(0, 10) ?? ""),
  }));
  sections.push(formatCSV(headers, rows));
  sections.push("");

  for (const d of detailed) {
    if (d.status === "fulfilled") {
      const g = d.value;
      sections.push(`### ${sanitizeForOutput(g.name ?? "")}`);
      if (g.topicPolicy) {
        const topics = g.topicPolicy.topics ?? [];
        sections.push(`  Topic filters: ${topics.length}`);
        for (const t of topics.slice(0, 3)) {
          sections.push(`    - ${sanitizeForOutput(t.name ?? "")}: ${sanitizeForOutput(t.type ?? "")}`);
        }
      }
      if (g.contentPolicy) {
        const filters = g.contentPolicy.filters ?? [];
        sections.push(`  Content filters: ${filters.length}`);
      }
      if (g.wordPolicy) {
        sections.push(`  Managed word lists: ${((g.wordPolicy as any).managedWordLists ?? (g.wordPolicy as any).managedWordListsConfig ?? []).length}`);
        sections.push(`  Custom words: ${((g.wordPolicy as any).words ?? (g.wordPolicy as any).wordsConfig ?? []).length}`);
      }
      sections.push("");
    }
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, guardrails.length, rows.length, 0);

  return {
    content: trimmed,
    hints: [
      "Use tl_model_catalog to see which models support guardrails",
      "Guardrails can filter harmful content, PII, and custom topics",
    ],
    pagination,
  };
};
