import type { ToolContext } from "@hugr/kernel/tool";
import type { IAMProvider } from "../../adapter/client.js";
import type { IamGroupListParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { ListGroupsCommand, type Group } from "@aws-sdk/client-iam";

function resolveMaxPages(env?: Record<string, unknown>): number {
  const raw = env?.["HUGR_MAX_PAGES"];
  if (typeof raw === "string") {
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 1 && n <= 200) return Math.floor(n);
  }
  return 10;
}

export const iamGroupListHandler = async (
  rawParams: IamGroupListParams,
  ctx: ToolContext<IAMProvider>,
) => {
  const params = rawParams;

  const groups: Group[] = [];
  let marker: string | undefined = params.cursor;
  const MAX_PAGES = resolveMaxPages(ctx.env);
  let truncated = false;
  for (let page = 0; page < MAX_PAGES; page++) {
    const command: ConstructorParameters<typeof ListGroupsCommand>[0] = { MaxItems: 100, Marker: marker };
    if (params.path_prefix) {
      command.PathPrefix = params.path_prefix;
    }
    const response = await ctx.provider.iam.send(new ListGroupsCommand(command));
    groups.push(...(response.Groups ?? []));
    marker = response.Marker;
    if (!marker) break;
  }
  if (marker) truncated = true;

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

  const baseHints: string[] = [
    "Use tl_group_membership_audit for members and policies of each group",
    "Groups simplify policy management — users inherit group policies",
  ];
  const hints = truncated
    ? [...baseHints, `Output truncated — ${groups.length} groups processed. Pass cursor="${marker}" to continue from this point.`]
    : baseHints;

  const finalPagination = truncated ? { ...pagination, hasMore: true, nextCursor: marker } : pagination;
  return { content: trimmed, hints, pagination: finalPagination };
};
