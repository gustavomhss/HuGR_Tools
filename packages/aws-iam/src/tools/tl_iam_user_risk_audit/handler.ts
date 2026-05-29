import type { ToolContext } from "@hugr/kernel/tool";
import type { IAMProvider } from "../../adapter/client.js";
import type { IamUserRiskAuditParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { ACCESS_KEY_MAX_AGE_DAYS } from "../../constants.js";
import {
  ListUsersCommand,
  ListAccessKeysCommand,
  GetAccessKeyLastUsedCommand,
  ListMFADevicesCommand,
} from "@aws-sdk/client-iam";

function daysSince(date: Date | undefined): number {
  if (!date) return 0;
  return Math.floor((Date.now() - date.getTime()) / (1000 * 60 * 60 * 24));
}

export const iamUserRiskAuditHandler = async (
  rawParams: IamUserRiskAuditParams,
  ctx: ToolContext<IAMProvider>,
) => {
  const params = rawParams as unknown as IamUserRiskAuditParams;
  const maxItems = params.limit ?? 50;

  const usersResp = await ctx.provider.iam.send(new ListUsersCommand({ MaxItems: maxItems }));
  const users = usersResp.Users ?? [];

  if (users.length === 0) {
    throw noDataError("IAM users", "this account");
  }

  // Audit up to 20 users in parallel
  const toAudit = users.slice(0, 20);
  const results = await Promise.allSettled(
    toAudit.map(async (user) => {
      const userName = user.UserName!;
      const [keysResp, mfaResp] = await Promise.all([
        ctx.provider.iam.send(new ListAccessKeysCommand({ UserName: userName })),
        ctx.provider.iam.send(new ListMFADevicesCommand({ UserName: userName })),
      ]);

      const keys = keysResp.AccessKeyMetadata ?? [];
      const mfaDevices = mfaResp.MFADevices ?? [];
      const hasMfa = mfaDevices.length > 0;

      // Check key ages and usage
      let oldestKeyAgeDays = 0;
      let unusedKeyPresent = false;
      const activeKeys = keys.filter(k => k.Status === "Active");

      for (const key of activeKeys) {
        const ageDays = daysSince(key.CreateDate);
        if (ageDays > oldestKeyAgeDays) oldestKeyAgeDays = ageDays;

        try {
          const lastUsed = await ctx.provider.iam.send(new GetAccessKeyLastUsedCommand({ AccessKeyId: key.AccessKeyId! }));
          if (!lastUsed.AccessKeyLastUsed?.LastUsedDate) {
            unusedKeyPresent = true;
          } else {
            const daysSinceUsed = daysSince(lastUsed.AccessKeyLastUsed.LastUsedDate);
            if (daysSinceUsed > 90) unusedKeyPresent = true;
          }
        } catch {
          // Could not check usage — skip
        }
      }

      // Risk scoring
      let riskLevel: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW" = "LOW";
      if (!hasMfa && activeKeys.length > 0) riskLevel = "CRITICAL";
      else if (!hasMfa) riskLevel = "HIGH";
      else if (oldestKeyAgeDays > ACCESS_KEY_MAX_AGE_DAYS) riskLevel = "HIGH";
      else if (unusedKeyPresent) riskLevel = "MEDIUM";

      return {
        userName,
        hasMfa,
        accessKeyCount: activeKeys.length,
        oldestKeyAgeDays,
        unusedKeyPresent,
        riskLevel,
      };
    }),
  );

  const audited = results
    .filter((r) => r.status === "fulfilled")
    .map((r) => (r as PromiseFulfilledResult<{ userName: string; hasMfa: boolean; accessKeyCount: number; oldestKeyAgeDays: number; unusedKeyPresent: boolean; riskLevel: string }>).value);

  // Sort by risk level
  const riskOrder: Record<string, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
  audited.sort((a, b) => (riskOrder[a.riskLevel] ?? 4) - (riskOrder[b.riskLevel] ?? 4));

  const critical = audited.filter(u => u.riskLevel === "CRITICAL").length;
  const high = audited.filter(u => u.riskLevel === "HIGH").length;
  const medium = audited.filter(u => u.riskLevel === "MEDIUM").length;
  const low = audited.filter(u => u.riskLevel === "LOW").length;

  const sections: string[] = [];
  sections.push("## IAM User Risk Audit");
  sections.push(`Users audited: ${audited.length}/${users.length}`);
  sections.push(`Risk: ${critical} CRITICAL, ${high} HIGH, ${medium} MEDIUM, ${low} LOW`);
  sections.push("");

  const headers = ["User", "Risk", "MFA", "ActiveKeys", "OldestKeyDays", "UnusedKey"];
  const rows = audited.map(u => ({
    User: sanitizeForOutput(u.userName),
    Risk: u.riskLevel,
    MFA: u.hasMfa ? "YES" : "NO",
    ActiveKeys: `${u.accessKeyCount}`,
    OldestKeyDays: `${u.oldestKeyAgeDays}`,
    UnusedKey: u.unusedKeyPresent ? "YES" : "NO",
  }));

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, audited.length, audited.length, 0);

  const hints: string[] = [
    "Use tl_iam_user_detail for deep-dive on a specific user",
    "Use tl_access_key_rotation_check for key rotation details",
    "Use tl_mfa_compliance_report for a dedicated MFA compliance view",
    ...(critical > 0 ? [`CRITICAL: ${critical} user(s) with active access keys but NO MFA`] : []),
    ...(high > 0 ? [`HIGH: ${high} user(s) with no MFA or old keys (>${ACCESS_KEY_MAX_AGE_DAYS}d)`] : []),
  ];

  return { content: trimmed, hints, pagination };
};
