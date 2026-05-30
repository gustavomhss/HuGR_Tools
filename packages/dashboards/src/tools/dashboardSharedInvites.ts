// Dashboards Tool — dashboard_shared_invites (PRO tier)
// Lists invitations for shared dashboard via getSharedDashboardInvites API
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { DashboardSharedInvitesParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";
import { formatTimestamp } from "./helpers.js";

interface InviteRow {
  email: string;
  access_type: string;
  created_at: string;
}

export const dashboardSharedInvitesHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as DashboardSharedInvitesParams;
  const detail = params.detail as DetailLevel;

  const raw = (await ctx.provider.getSharedDashboardInvites(
    params.token,
    params.page_size,
    params.page_number,
  )) as {
    data?: Array<{
      id?: string;
      type?: string;
      attributes?: {
        email?: string;
        access_type?: string;
        created_at?: string;
      };
    }>;
  };

  const invites = raw.data ?? [];

  const rows: InviteRow[] = invites.map((inv) => ({
    email: inv.attributes?.email ?? "unknown",
    access_type: inv.attributes?.access_type ?? "unknown",
    created_at: inv.attributes?.created_at ? formatTimestamp(inv.attributes.created_at) : "",
  }));

  const maxResults = getMaxResults(detail);
  const shownRows = rows.slice(0, maxResults);

  const headers: (keyof InviteRow)[] = ["email", "access_type", "created_at"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(rows.length > shownRows.length
    ? `Showing ${shownRows.length} of ${rows.length} invitations`
    : `${rows.length} invitations for shared dashboard`);

  // Assemble output
  const header = `# dashboard_shared_invites response (${detail} mode)\n\n## Invitations\n\n`;
  const hintsSection = `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;
  const fullContent = header + csv + hintsSection;

  // Token budget enforcement
  const budget = getTokenBudget(detail, ctx.env);
  const { content, pagination } = enforceTokenBudget(fullContent, budget, rows.length, shownRows.length, 0);

  return { content, hints, pagination };
};
