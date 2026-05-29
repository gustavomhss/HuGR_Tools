import type { ToolContext } from "@hugr/kernel/tool";
import type { IAMProvider } from "../../adapter/client.js";
import type { IamUserListParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { ListUsersCommand, type User } from "@aws-sdk/client-iam";

function resolveMaxPages(env?: Record<string, unknown>): number {
  const raw = env?.["HUGR_MAX_PAGES"];
  if (typeof raw === "string") {
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 1 && n <= 200) return Math.floor(n);
  }
  return 10;
}

export const iamUserListHandler = async (
  rawParams: IamUserListParams,
  ctx: ToolContext<IAMProvider>,
) => {
  const params = rawParams;

  const users: User[] = [];
  let marker: string | undefined = params.cursor;
  const MAX_PAGES = resolveMaxPages(ctx.env);
  let truncated = false;
  for (let page = 0; page < MAX_PAGES; page++) {
    const command: ConstructorParameters<typeof ListUsersCommand>[0] = { MaxItems: 100, Marker: marker };
    if (params.path_prefix) {
      command.PathPrefix = params.path_prefix;
    }
    const response = await ctx.provider.iam.send(new ListUsersCommand(command));
    users.push(...(response.Users ?? []));
    marker = response.Marker;
    if (!marker) break;
  }
  if (marker) truncated = true;

  if (users.length === 0) {
    throw noDataError("IAM users", "this account");
  }

  const sections: string[] = [];
  sections.push(`## IAM Users (${users.length})`);
  sections.push("");

  const maxResults = getMaxResults("concise");
  const shown = users.slice(0, maxResults);

  const headers = ["UserName", "UserId", "Path", "Created", "PasswordLastUsed"];
  const rows = shown.map(u => ({
    UserName: sanitizeForOutput(u.UserName ?? ""),
    UserId: sanitizeForOutput(u.UserId ?? ""),
    Path: sanitizeForOutput(u.Path ?? "/"),
    Created: sanitizeForOutput(u.CreateDate?.toISOString().slice(0, 10) ?? "N/A"),
    PasswordLastUsed: sanitizeForOutput(u.PasswordLastUsed?.toISOString().slice(0, 10) ?? "never"),
  }));

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, users.length, shown.length, 0);

  const baseHints: string[] = [
    "Use tl_iam_user_detail for in-depth info on a specific user",
    "Use tl_iam_user_risk_audit for security posture of all users",
    "Use tl_mfa_compliance_report to check MFA enrollment",
  ];
  const hints = truncated
    ? [...baseHints, `Output truncated — ${users.length} users processed. Pass cursor="${marker}" to continue from this point.`]
    : baseHints;

  const finalPagination = truncated ? { ...pagination, hasMore: true, nextCursor: marker } : pagination;
  return { content: trimmed, hints, pagination: finalPagination };
};
