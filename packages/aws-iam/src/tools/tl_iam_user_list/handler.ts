import type { ToolContext } from "@hugr/kernel/tool";
import type { IAMProvider } from "../../adapter/client.js";
import type { IamUserListParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { ListUsersCommand } from "@aws-sdk/client-iam";

export const iamUserListHandler = async (
  rawParams: IamUserListParams,
  ctx: ToolContext<IAMProvider>,
) => {
  const params = rawParams as unknown as IamUserListParams;
  const maxItems = params.limit ?? 50;

  const command: ConstructorParameters<typeof ListUsersCommand>[0] = { MaxItems: maxItems };
  if (params.path_prefix) {
    command.PathPrefix = params.path_prefix;
  }

  const response = await ctx.provider.iam.send(new ListUsersCommand(command));
  const users = response.Users ?? [];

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

  const hints: string[] = [
    "Use tl_iam_user_detail for in-depth info on a specific user",
    "Use tl_iam_user_risk_audit for security posture of all users",
    "Use tl_mfa_compliance_report to check MFA enrollment",
  ];

  return { content: trimmed, hints, pagination };
};
