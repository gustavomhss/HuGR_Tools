// Logs Tool — log_restriction_roles (PRO tier)
// Lists roles assigned to a specific restriction query via listLogRestrictionQueryRoles
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { LogRestrictionRolesParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";

interface LogRestrictionRoleRow {
  role_id: string;
  role_name: string;
}

export const logRestrictionRolesHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as LogRestrictionRolesParams;
  const detail = params.detail as DetailLevel;

  // Fetch roles for the specified restriction query
  const raw = (await ctx.provider.listLogRestrictionQueryRoles(params.restriction_query_id)) as {
    data?: Array<{
      id?: string;
      type?: string;
      attributes?: {
        name?: string;
        [key: string]: unknown;
      };
    }>;
  };

  const roles = raw.data ?? [];

  // Build rows
  const rows: LogRestrictionRoleRow[] = roles.map((role) => ({
    role_id: role.id ?? "unknown",
    role_name: role.attributes?.name ?? "unknown",
  }));

  // Truncate to max results
  const maxResults = getMaxResults(detail);
  const shownRows = rows.slice(0, maxResults);

  // Build CSV
  const headers: (keyof LogRestrictionRoleRow)[] = ["role_id", "role_name"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(rows.length > shownRows.length
    ? `Showing ${shownRows.length} of ${rows.length} roles assigned to restriction query`
    : `${rows.length} roles assigned to restriction query`);

  // Assemble output
  const header = `# log_restriction_roles response (${detail} mode)\n\n## Log Restriction Query Roles\n\n`;
  const hintsSection = `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;
  const fullContent = header + csv + hintsSection;

  // Token budget enforcement
  const budget = getTokenBudget(detail, ctx.env);
  const { content, pagination } = enforceTokenBudget(
    fullContent,
    budget,
    rows.length,
    shownRows.length,
    0,
  );

  return { content, hints, pagination };
};
