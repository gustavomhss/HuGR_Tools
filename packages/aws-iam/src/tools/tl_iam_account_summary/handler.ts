import type { ToolContext } from "@hugr/kernel/tool";
import type { IAMProvider } from "../../adapter/client.js";
import type { IamAccountSummaryParams } from "./schema.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { GetAccountSummaryCommand } from "@aws-sdk/client-iam";

const SECURITY_KEYS = [
  "Users", "Groups", "Roles", "Policies",
  "MFADevices", "MFADevicesInUse",
  "AccountAccessKeysPresent", "AccountMFAEnabled",
  "AccountSigningCertificatesPresent",
  "AccessKeysPerUserQuota", "GroupsPerUserQuota",
  "PoliciesQuota", "GroupsQuota", "UsersQuota", "RolesQuota",
];

export const iamAccountSummaryHandler = async (
  _rawParams: IamAccountSummaryParams,
  ctx: ToolContext<IAMProvider>,
) => {
  const response = await ctx.provider.iam.send(new GetAccountSummaryCommand({}));
  const summary = response.SummaryMap;

  if (!summary || Object.keys(summary).length === 0) {
    throw noDataError("account summary", "this account");
  }

  const sections: string[] = [];
  sections.push("## IAM Account Summary");
  sections.push("");

  // Key security metrics
  sections.push("### Security Posture");
  const accountMfa = summary["AccountMFAEnabled"] ?? 0;
  const rootKeys = summary["AccountAccessKeysPresent"] ?? 0;
  sections.push(`Root account MFA: ${accountMfa === 1 ? "ENABLED" : "DISABLED"}`);
  sections.push(`Root access keys: ${rootKeys === 0 ? "NONE (good)" : `${rootKeys} PRESENT (risk!)`}`);
  sections.push("");

  // User stats
  const users = summary["Users"] ?? 0;
  const mfaDevices = summary["MFADevicesInUse"] ?? 0;
  sections.push("### Users & MFA");
  sections.push(`Users: ${users}`);
  sections.push(`MFA devices in use: ${mfaDevices}`);
  sections.push(`MFA coverage: ${users > 0 ? ((mfaDevices / users) * 100).toFixed(0) : 0}%`);
  sections.push("");

  // Resources
  sections.push("### Resource Counts");
  sections.push(`Groups: ${summary["Groups"] ?? 0}`);
  sections.push(`Roles: ${summary["Roles"] ?? 0}`);
  sections.push(`Policies: ${summary["Policies"] ?? 0}`);
  sections.push(`Instance profiles: ${summary["InstanceProfiles"] ?? 0}`);
  sections.push(`Server certificates: ${summary["ServerCertificates"] ?? 0}`);
  sections.push("");

  // Quotas
  sections.push("### Quota Usage");
  const usersQuota = summary["UsersQuota"] ?? 5000;
  const rolesQuota = summary["RolesQuota"] ?? 1000;
  const policiesQuota = summary["PoliciesQuota"] ?? 1500;
  const groupsQuota = summary["GroupsQuota"] ?? 300;
  sections.push(`Users: ${users}/${usersQuota} (${((users / usersQuota) * 100).toFixed(0)}%)`);
  sections.push(`Roles: ${summary["Roles"] ?? 0}/${rolesQuota}`);
  sections.push(`Policies: ${summary["Policies"] ?? 0}/${policiesQuota}`);
  sections.push(`Groups: ${summary["Groups"] ?? 0}/${groupsQuota}`);

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

  const findings: string[] = [];
  if (accountMfa !== 1) findings.push("CRITICAL: Root account MFA is NOT enabled");
  if (rootKeys > 0) findings.push("HIGH: Root account has access keys — remove them");
  if (users > 0 && mfaDevices / users < 0.8) findings.push(`MEDIUM: Only ${((mfaDevices / users) * 100).toFixed(0)}% MFA coverage`);

  const hints: string[] = [
    "Use tl_mfa_compliance_report for per-user MFA details",
    "Use tl_iam_user_risk_audit for a full user risk assessment",
    "Use tl_access_key_rotation_check for key rotation compliance",
    ...findings,
  ];

  return { content: trimmed, hints, pagination };
};
