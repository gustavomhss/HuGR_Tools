// APM Tool 03 — apm_service_list (FREE tier)
// Lists all APM-instrumented services via getApmServices API
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { ApmServiceListParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "@hugr-datadog/shared";
import { ToolExecutionError } from "@hugr/kernel/formatter";

interface ServiceRow {
  service: string;
  type: string;
  language: string;
  framework: string;
}

export const apmServiceListHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as ApmServiceListParams;
  const env = params.environment ?? "production";

  // Fetch APM services for the environment
  const raw = (await ctx.provider.getApmServices(env)) as {
    data?: Array<{
      id?: string;
      attributes?: {
        name?: string;
        type?: string;
        language?: string;
        framework?: string;
        service_name?: string;
      };
    }>;
  };

  const services = raw.data ?? [];

  // EDGE-ASL-001: No services
  if (services.length === 0) {
    throw new ToolExecutionError(
      "no_data",
      `No APM services found in '${env}' environment.`,
      "Verify the environment name. Check that services are instrumented with Datadog APM.",
    );
  }

  // Build rows
  const rows: ServiceRow[] = services.map((svc) => {
    const attrs = svc.attributes ?? {};
    return {
      service: attrs.name ?? attrs.service_name ?? svc.id ?? "unknown",
      type: attrs.type ?? "unknown",
      language: attrs.language ?? "unknown",
      framework: attrs.framework ?? "unknown",
    };
  });

  // Sort alphabetically by service name
  rows.sort((a, b) => a.service.localeCompare(b.service));

  // Build CSV
  const headers: (keyof ServiceRow)[] = ["service", "type", "language", "framework"];
  const csv = formatCSV(headers, rows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(`${rows.length} services in ${env} environment`);

  // Count by type
  const typeCounts = new Map<string, number>();
  for (const row of rows) {
    typeCounts.set(row.type, (typeCounts.get(row.type) ?? 0) + 1);
  }
  if (typeCounts.size > 1) {
    const breakdown = [...typeCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([type, count]) => `${count} ${type}`)
      .join(", ");
    hints.push(`By type: ${breakdown}`);
  }

  // Count by language
  const langCounts = new Map<string, number>();
  for (const row of rows) {
    if (row.language !== "unknown") {
      langCounts.set(row.language, (langCounts.get(row.language) ?? 0) + 1);
    }
  }
  if (langCounts.size > 0) {
    const breakdown = [...langCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([lang, count]) => `${count} ${lang}`)
      .join(", ");
    hints.push(`By language: ${breakdown}`);
  }

  // Assemble output
  const header = `# apm_service_list response\n\n## Services (${env})\n\n`;
  const hintsSection = `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;
  const fullContent = header + csv + hintsSection;

  // Token budget enforcement (apm_service_list has no detail param — use concise)
  const budget = getTokenBudget("concise", ctx.env);
  const { content, pagination } = enforceTokenBudget(
    fullContent,
    budget,
    rows.length,
    rows.length,
    0,
  );

  return { content, hints, pagination };
};
