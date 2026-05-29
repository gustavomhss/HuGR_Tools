import type { ToolContext } from "@hugr/kernel/tool";
import type { IAMProvider } from "../../adapter/client.js";
import type { IamUserDetailParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { validateRequiredString } from "../../formatter/errors.js";
import {
  GetUserCommand,
  ListUserPoliciesCommand,
  ListAttachedUserPoliciesCommand,
  ListAccessKeysCommand,
  ListMFADevicesCommand,
  ListGroupsForUserCommand,
} from "@aws-sdk/client-iam";

export const iamUserDetailHandler = async (
  rawParams: IamUserDetailParams,
  ctx: ToolContext<IAMProvider>,
) => {
  const params = rawParams as unknown as IamUserDetailParams;
  validateRequiredString(rawParams, "user_name", "user_name");
  const userName = params.user_name;

  const [userResp, inlineResp, attachedResp, keysResp, mfaResp, groupsResp] = await Promise.all([
    ctx.provider.iam.send(new GetUserCommand({ UserName: userName })),
    ctx.provider.iam.send(new ListUserPoliciesCommand({ UserName: userName })),
    ctx.provider.iam.send(new ListAttachedUserPoliciesCommand({ UserName: userName })),
    ctx.provider.iam.send(new ListAccessKeysCommand({ UserName: userName })),
    ctx.provider.iam.send(new ListMFADevicesCommand({ UserName: userName })),
    ctx.provider.iam.send(new ListGroupsForUserCommand({ UserName: userName })),
  ]);

  const user = userResp.User;
  const sections: string[] = [];
  sections.push(`## IAM User: ${sanitizeForOutput(userName)}`);
  sections.push("");

  if (user) {
    sections.push(`ARN: ${sanitizeForOutput(user.Arn ?? "")}`);
    sections.push(`UserId: ${sanitizeForOutput(user.UserId ?? "")}`);
    sections.push(`Path: ${sanitizeForOutput(user.Path ?? "/")}`);
    sections.push(`Created: ${user.CreateDate?.toISOString().slice(0, 10) ?? "N/A"}`);
    sections.push(`PasswordLastUsed: ${user.PasswordLastUsed?.toISOString().slice(0, 10) ?? "never"}`);
    sections.push("");
  }

  // Policies
  const inlinePolicies = inlineResp.PolicyNames ?? [];
  const attachedPolicies = attachedResp.AttachedPolicies ?? [];
  sections.push(`## Policies (${inlinePolicies.length} inline, ${attachedPolicies.length} attached)`);
  if (inlinePolicies.length > 0 || attachedPolicies.length > 0) {
    const pHeaders = ["PolicyName", "Type", "ARN"];
    const pRows = [
      ...inlinePolicies.map(p => ({ PolicyName: sanitizeForOutput(p), Type: "inline", ARN: "N/A" })),
      ...attachedPolicies.map(p => ({ PolicyName: sanitizeForOutput(p.PolicyName ?? ""), Type: "attached", ARN: sanitizeForOutput(p.PolicyArn ?? "") })),
    ];
    sections.push(formatCSV(pHeaders, pRows));
  }
  sections.push("");

  // Access keys
  const keys = keysResp.AccessKeyMetadata ?? [];
  sections.push(`## Access Keys (${keys.length})`);
  if (keys.length > 0) {
    const kHeaders = ["AccessKeyId", "Status", "Created"];
    const kRows = keys.map(k => ({
      AccessKeyId: sanitizeForOutput(k.AccessKeyId ?? ""),
      Status: sanitizeForOutput(k.Status ?? ""),
      Created: k.CreateDate?.toISOString().slice(0, 10) ?? "N/A",
    }));
    sections.push(formatCSV(kHeaders, kRows));
  }
  sections.push("");

  // MFA
  const mfaDevices = mfaResp.MFADevices ?? [];
  sections.push(`## MFA Devices (${mfaDevices.length})`);
  if (mfaDevices.length > 0) {
    const mHeaders = ["SerialNumber", "EnableDate"];
    const mRows = mfaDevices.map(d => ({
      SerialNumber: sanitizeForOutput(d.SerialNumber ?? ""),
      EnableDate: d.EnableDate?.toISOString().slice(0, 10) ?? "N/A",
    }));
    sections.push(formatCSV(mHeaders, mRows));
  } else {
    sections.push("WARNING: No MFA devices configured");
  }
  sections.push("");

  // Groups
  const groups = groupsResp.Groups ?? [];
  sections.push(`## Groups (${groups.length})`);
  if (groups.length > 0) {
    sections.push(groups.map(g => sanitizeForOutput(g.GroupName ?? "")).join(", "));
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

  const hints: string[] = [
    "Use tl_iam_user_risk_audit for a risk assessment across all users",
    "Use tl_access_key_rotation_check to check key age and rotation status",
    ...(mfaDevices.length === 0 ? ["CRITICAL: This user has no MFA — enable MFA immediately"] : []),
  ];

  return { content: trimmed, hints, pagination };
};
