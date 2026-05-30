// Logs Tool — log_archive_roles (PRO tier)
// Lists roles with read access to a specific log archive via listLogArchiveRoles
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { LogArchiveRolesParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";

interface LogArchiveRoleRow {
  role_id: string;
  role_name: string;
}

export const logArchiveRolesHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as LogArchiveRolesParams;
  const detail = params.detail as DetailLevel;

  // Fetch roles for the specified archive
  const raw = (await ctx.provider.listLogArchiveRoles(params.archive_id)) as {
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
  const rows: LogArchiveRoleRow[] = roles.map((role) => ({
    role_id: role.id ?? "unknown",
    role_name: role.attributes?.name ?? "unknown",
  }));

  // Truncate to max results
  const maxResults = getMaxResults(detail);
  const shownRows = rows.slice(0, maxResults);

  // Build CSV
  const headers: (keyof LogArchiveRoleRow)[] = ["role_id", "role_name"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(rows.length > shownRows.length
    ? `Showing ${shownRows.length} of ${rows.length} roles with read access to archive`
    : `${rows.length} roles with read access to archive`);

  // Assemble output
  const header = `# log_archive_roles response (${detail} mode)\n\n## Log Archive Roles\n\n`;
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
