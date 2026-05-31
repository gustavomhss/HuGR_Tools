import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsSecurityProvider } from "../../adapter/client.js";
import type { SecretsRotationComplianceParams } from "./schema.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { ListSecretsCommand } from "@aws-sdk/client-secrets-manager";

export const secretsRotationComplianceHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<AwsSecurityProvider>): Promise<ToolResult> => {
  const params = rawParams as SecretsRotationComplianceParams;
  const maxAge = params.max_age_days ?? 90;

  const resp = await ctx.provider.secrets.send(new ListSecretsCommand({ MaxResults: 100 }));
  const secrets = resp.SecretList ?? [];
  if (secrets.length === 0) throw noDataError("secrets", "Secrets Manager");

  const now = Date.now();
  const headers = ["Name", "Rotation", "DaysSinceRotation", "Compliant"];
  const rows: Record<string, string>[] = [];
  let nonCompliant = 0;

  for (const s of secrets) {
    const lastRotated = s.LastRotatedDate ?? s.CreatedDate;
    const days = lastRotated ? Math.floor((now - lastRotated.getTime()) / 86400000) : 999;
    const compliant = s.RotationEnabled === true && days <= maxAge;
    if (!compliant) nonCompliant++;
    rows.push({
      Name: sanitizeForOutput(s.Name ?? ""),
      Rotation: s.RotationEnabled ? "YES" : "NO",
      DaysSinceRotation: String(days),
      Compliant: compliant ? "YES" : "NO",
    });
  }

  const content = `## Secrets Rotation Compliance (${rows.length}, max ${maxAge} days)\nNon-compliant: ${nonCompliant}/${rows.length}\n\n${formatCSV(headers, rows)}`;
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, rows.length, rows.length, 0);
  return { content: trimmed, hints: ["Use tl_secrets_inventory for full inventory", ...(nonCompliant > 0 ? [`CRITICAL: ${nonCompliant} secrets not compliant with ${maxAge}-day rotation policy`] : [])], pagination };
};
