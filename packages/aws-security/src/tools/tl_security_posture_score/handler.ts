import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsSecurityProvider } from "../../adapter/client.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { ListDetectorsCommand } from "@aws-sdk/client-guardduty";
import { GetEnabledStandardsCommand } from "@aws-sdk/client-securityhub";
import { ListCoverageCommand } from "@aws-sdk/client-inspector2";
import { ListKeysCommand } from "@aws-sdk/client-kms";
import { ListSecretsCommand } from "@aws-sdk/client-secrets-manager";

export const securityPostureScoreHandler = async (_rawParams: Record<string, unknown>, ctx: ToolContext<AwsSecurityProvider>): Promise<ToolResult> => {
  const [rGd, rSh, rInsp, rKms, rSec] = await Promise.allSettled([
    ctx.provider.guardduty.send(new ListDetectorsCommand({ MaxResults: 1 })),
    ctx.provider.securityhub.send(new GetEnabledStandardsCommand({ MaxResults: 1 })),
    ctx.provider.inspector.send(new ListCoverageCommand({ maxResults: 1 })),
    ctx.provider.kms.send(new ListKeysCommand({ Limit: 1 })),
    ctx.provider.secrets.send(new ListSecretsCommand({ MaxResults: 1 })),
  ]);

  let score = 0;
  const maxScore = 100;
  const checks: string[] = [];

  const gdOk = rGd.status === "fulfilled" && (rGd.value.DetectorIds ?? []).length > 0;
  if (gdOk) { score += 25; checks.push("[PASS] GuardDuty enabled (25pts)"); } else { checks.push("[FAIL] GuardDuty not enabled (0/25pts)"); }

  const shOk = rSh.status === "fulfilled" && (rSh.value.StandardsSubscriptions ?? []).length > 0;
  if (shOk) { score += 25; checks.push("[PASS] Security Hub standards enabled (25pts)"); } else { checks.push("[FAIL] Security Hub not configured (0/25pts)"); }

  const inspOk = rInsp.status === "fulfilled" && (rInsp.value.coveredResources ?? []).length > 0;
  if (inspOk) { score += 20; checks.push("[PASS] Inspector scanning active (20pts)"); } else { checks.push("[FAIL] Inspector not scanning (0/20pts)"); }

  const kmsOk = rKms.status === "fulfilled" && (rKms.value.Keys ?? []).length > 0;
  if (kmsOk) { score += 15; checks.push("[PASS] KMS keys present (15pts)"); } else { checks.push("[FAIL] No KMS keys found (0/15pts)"); }

  const secOk = rSec.status === "fulfilled" && (rSec.value.SecretList ?? []).length > 0;
  if (secOk) { score += 15; checks.push("[PASS] Secrets Manager in use (15pts)"); } else { checks.push("[FAIL] Secrets Manager not in use (0/15pts)"); }

  const grade = score >= 90 ? "A" : score >= 75 ? "B" : score >= 50 ? "C" : score >= 25 ? "D" : "F";

  const sections: string[] = [];
  sections.push(`## Security Posture Score: ${score}/${maxScore} (Grade: ${grade})`);
  sections.push("");
  sections.push("## Checks");
  for (const c of checks) sections.push(`  ${c}`);

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return {
    content: trimmed,
    hints: [
      "Use tl_threat_detection_dashboard for service-level details",
      ...(score < 75 ? ["ACTION NEEDED: Enable missing security services to improve posture"] : []),
    ],
    pagination,
  };
};
