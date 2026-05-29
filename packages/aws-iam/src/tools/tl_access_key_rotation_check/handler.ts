import type { ToolContext } from "@hugr/kernel/tool";
import type { IAMProvider } from "../../adapter/client.js";
import type { AccessKeyRotationCheckParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { ACCESS_KEY_MAX_AGE_DAYS, ACCESS_KEY_WARN_AGE_DAYS } from "../../constants.js";
import {
  ListUsersCommand,
  ListAccessKeysCommand,
  GetAccessKeyLastUsedCommand,
} from "@aws-sdk/client-iam";

function daysSince(date: Date | undefined): number {
  if (!date) return 0;
  return Math.floor((Date.now() - date.getTime()) / (1000 * 60 * 60 * 24));
}

interface KeyInfo {
  userName: string;
  keyId: string;
  status: string;
  ageDays: number;
  lastUsedDays: number | null;
  compliance: "OK" | "WARN" | "OVERDUE" | "UNUSED";
}

export const accessKeyRotationCheckHandler = async (
  rawParams: AccessKeyRotationCheckParams,
  ctx: ToolContext<IAMProvider>,
) => {
  const params = rawParams as unknown as AccessKeyRotationCheckParams;
  const maxItems = params.limit ?? 50;
  const maxAge = params.max_age_days ?? ACCESS_KEY_MAX_AGE_DAYS;

  const usersResp = await ctx.provider.iam.send(new ListUsersCommand({ MaxItems: maxItems }));
  const users = usersResp.Users ?? [];

  if (users.length === 0) {
    throw noDataError("IAM users", "this account");
  }

  // Check keys for up to 20 users
  const toCheck = users.slice(0, 20);
  const allKeys: KeyInfo[] = [];

  const results = await Promise.allSettled(
    toCheck.map(async (user) => {
      const userName = user.UserName!;
      const keysResp = await ctx.provider.iam.send(new ListAccessKeysCommand({ UserName: userName }));
      const keys = keysResp.AccessKeyMetadata ?? [];
      const keyInfos: KeyInfo[] = [];

      for (const key of keys) {
        const ageDays = daysSince(key.CreateDate);
        let lastUsedDays: number | null = null;

        try {
          const lastUsedResp = await ctx.provider.iam.send(new GetAccessKeyLastUsedCommand({ AccessKeyId: key.AccessKeyId! }));
          if (lastUsedResp.AccessKeyLastUsed?.LastUsedDate) {
            lastUsedDays = daysSince(lastUsedResp.AccessKeyLastUsed.LastUsedDate);
          }
        } catch {
          // Skip usage check
        }

        let compliance: "OK" | "WARN" | "OVERDUE" | "UNUSED" = "OK";
        if (lastUsedDays === null && ageDays > 30) compliance = "UNUSED";
        else if (ageDays > maxAge) compliance = "OVERDUE";
        else if (ageDays > ACCESS_KEY_WARN_AGE_DAYS) compliance = "WARN";

        keyInfos.push({
          userName,
          keyId: key.AccessKeyId ?? "",
          status: key.Status ?? "Unknown",
          ageDays,
          lastUsedDays,
          compliance,
        });
      }

      return keyInfos;
    }),
  );

  for (const result of results) {
    if (result.status === "fulfilled") {
      allKeys.push(...result.value);
    }
  }

  if (allKeys.length === 0) {
    throw noDataError("access keys", "any IAM users in this account");
  }

  // Sort by compliance severity
  const complianceOrder: Record<string, number> = { OVERDUE: 0, UNUSED: 1, WARN: 2, OK: 3 };
  allKeys.sort((a, b) => (complianceOrder[a.compliance] ?? 4) - (complianceOrder[b.compliance] ?? 4));

  const overdue = allKeys.filter(k => k.compliance === "OVERDUE").length;
  const unused = allKeys.filter(k => k.compliance === "UNUSED").length;
  const warn = allKeys.filter(k => k.compliance === "WARN").length;
  const ok = allKeys.filter(k => k.compliance === "OK").length;

  const sections: string[] = [];
  sections.push("## Access Key Rotation Check");
  sections.push(`Users checked: ${toCheck.length}/${users.length}`);
  sections.push(`Keys found: ${allKeys.length}`);
  sections.push(`Max age policy: ${maxAge} days`);
  sections.push(`Compliance: ${overdue} OVERDUE, ${unused} UNUSED, ${warn} WARN, ${ok} OK`);
  sections.push("");

  const headers = ["User", "KeyId", "Status", "AgeDays", "LastUsedDays", "Compliance"];
  const rows = allKeys.map(k => ({
    User: sanitizeForOutput(k.userName),
    KeyId: sanitizeForOutput(k.keyId.slice(0, 8) + "..."),
    Status: k.status,
    AgeDays: `${k.ageDays}`,
    LastUsedDays: k.lastUsedDays !== null ? `${k.lastUsedDays}` : "never",
    Compliance: k.compliance,
  }));

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, allKeys.length, allKeys.length, 0);

  const hints: string[] = [
    "Rotate overdue keys immediately — create new key, update apps, deactivate old key",
    "Unused keys should be deactivated and deleted",
    "Use tl_iam_user_risk_audit for a broader risk view",
    ...(overdue > 0 ? [`HIGH: ${overdue} key(s) exceed ${maxAge}-day rotation policy`] : []),
    ...(unused > 0 ? [`MEDIUM: ${unused} key(s) appear unused — consider deletion`] : []),
    ...(toCheck.length < users.length
      ? [`Output truncated — checked ${toCheck.length} of ${users.length} users (${Math.round((1 - toCheck.length / users.length) * 100)}% omitted); lower limit or paginate to see remaining users`]
      : []),
    ...(trimmed !== content ? ["Token budget enforced — response was trimmed; refine filters or reduce limit to see full output"] : []),
  ];

  return { content: trimmed, hints, pagination };
};
