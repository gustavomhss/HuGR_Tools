// Monitors Tool — monitor_config_policies (PRO tier)
// Lists configuration policies via listMonitorConfigPolicies API
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { MonitorConfigPoliciesParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";

interface ConfigPolicyRow {
  id: string;
  policy_type: string;
  tag_key: string;
  tag_value: string;
  policy: string;
}

export const monitorConfigPoliciesHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as MonitorConfigPoliciesParams;
  const detail = params.detail as DetailLevel;

  const raw = (await ctx.provider.listMonitorConfigPolicies()) as {
    data?: Array<{
      id?: string;
      type?: string;
      attributes?: {
        policy_type?: string;
        policy?: {
          tag_key?: string;
          tag_value?: string;
          [key: string]: unknown;
        };
        [key: string]: unknown;
      };
    }>;
  };

  const policies = raw.data ?? [];

  // Build rows
  const rows: ConfigPolicyRow[] = policies.map((p) => ({
    id: p.id ?? "",
    policy_type: p.attributes?.policy_type ?? "unknown",
    tag_key: p.attributes?.policy?.tag_key ?? "",
    tag_value: p.attributes?.policy?.tag_value ?? "",
    policy: JSON.stringify(p.attributes?.policy ?? {}),
  }));

  // Truncate to max results
  const maxResults = getMaxResults(detail);
  const shownRows = rows.slice(0, maxResults);

  // Build CSV
  const headers: (keyof ConfigPolicyRow)[] = ["id", "policy_type", "tag_key", "tag_value", "policy"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(rows.length > shownRows.length
    ? `Showing ${shownRows.length} of ${rows.length} configuration policies active`
    : `${rows.length} configuration policies active`);

  // Assemble output
  const header = `# monitor_config_policies response (${detail} mode)\n\n## Monitor Configuration Policies\n\n`;
  const hintsSection = `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;
  const fullContent = header + csv + hintsSection;

  // Token budget enforcement
  const budget = getTokenBudget(detail, ctx.env);
  const { content, pagination } = enforceTokenBudget(fullContent, budget, rows.length, shownRows.length, 0);

  return { content, hints, pagination };
};
