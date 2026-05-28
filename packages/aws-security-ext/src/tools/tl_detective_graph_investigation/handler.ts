import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsSecurityExtProvider } from "../../adapter/client.js";
import type { DetectiveGraphInvestigationParams } from "./schema.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { ListGraphsCommand, ListMembersCommand } from "@aws-sdk/client-detective";

export const detectiveGraphInvestigationHandler = async (rawParams: DetectiveGraphInvestigationParams, ctx: ToolContext<AwsSecurityExtProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as DetectiveGraphInvestigationParams;

  // List all behavior graphs
  const graphsResp = await ctx.provider.detective.send(new ListGraphsCommand({}));
  const graphs = graphsResp.GraphList ?? [];
  if (graphs.length === 0) throw noDataError("behavior graphs", "Detective");

  const graphHeaders = ["GraphArn", "Created"];
  const graphRows = graphs.map(g => ({
    GraphArn: sanitizeForOutput(g.Arn ?? ""),
    Created: sanitizeForOutput(g.CreatedTime ? new Date(g.CreatedTime).toISOString() : ""),
  }));

  let content = `## Detective Behavior Graphs (${graphs.length})\n\n${formatCSV(graphHeaders, graphRows)}\n`;

  // If a specific graph ARN is provided (or only one graph exists), list its members
  const targetArn = params.graph_arn ?? (graphs.length === 1 ? graphs[0]?.Arn : undefined);
  if (targetArn) {
    const membersResp = await ctx.provider.detective.send(new ListMembersCommand({ GraphArn: targetArn }));
    const members = membersResp.MemberDetails ?? [];

    if (members.length > 0) {
      const memberHeaders = ["AccountId", "Email", "Status", "Invited"];
      const memberRows = members.map(m => ({
        AccountId: sanitizeForOutput(m.AccountId ?? ""),
        Email: sanitizeForOutput(m.EmailAddress ?? ""),
        Status: sanitizeForOutput(m.Status ?? ""),
        Invited: sanitizeForOutput(m.InvitedTime ? new Date(m.InvitedTime).toISOString() : ""),
      }));

      const enabledCount = members.filter(m => m.Status === "ENABLED").length;
      content += `\n### Members for graph (${members.length} total, ${enabledCount} enabled)\n\n`;
      content += formatCSV(memberHeaders, memberRows);
    }
  }

  const budget = getTokenBudget("detailed");
  const totalItems = graphs.length;
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, totalItems, totalItems, 0);
  return {
    content: trimmed,
    hints: [
      "Use tl_detective_finding_groups for investigation indicators",
      "Provide graph_arn to see member accounts for a specific graph",
    ],
    pagination,
  };
};
