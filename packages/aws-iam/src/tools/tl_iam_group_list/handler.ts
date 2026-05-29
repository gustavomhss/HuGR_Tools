import type { ToolContext } from "@hugr/kernel/tool";
import type { IAMProvider } from "../../adapter/client.js";
import type { IamGroupListParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { ListGroupsCommand } from "@aws-sdk/client-iam";

export const iamGroupListHandler = async (
  rawParams: IamGroupListParams,
  ctx: ToolContext<IAMProvider>,
) => {
  const params = rawParams as unknown as IamGroupListParams;
  const maxItems = params.limit ?? 50;

  const command: ConstructorParameters<typeof ListGroupsCommand>[0] = { MaxItems: maxItems };
  if (params.path_prefix) {
    command.PathPrefix = params.path_prefix;
  }

  const response = await ctx.provider.iam.send(new ListGroupsCommand(command));
  const groups = response.Groups ?? [];

  if (groups.length === 0) {
    throw noDataError("IAM groups", "this account");
  }

  const sections: string[] = [];
  sections.push(`## IAM Groups (${groups.length})`);
  sections.push("");

  const maxResults = getMaxResults("concise");
  const shown = groups.slice(0, maxResults);

  const headers = ["GroupName", "GroupId", "Path", "Created", "ARN"];
  const rows = shown.map(g => ({
    GroupName: sanitizeForOutput(g.GroupName ?? ""),
    GroupId: sanitizeForOutput(g.GroupId ?? ""),
    Path: sanitizeForOutput(g.Path ?? "/"),
    Created: g.CreateDate?.toISOString().slice(0, 10) ?? "N/A",
    ARN: sanitizeForOutput(g.Arn ?? ""),
  }));

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, groups.length, shown.length, 0);

  const hints: string[] = [
    "Use tl_group_membership_audit for members and policies of each group",
    "Groups simplify policy management — users inherit group policies",
  ];

  return { content: trimmed, hints, pagination };
};
