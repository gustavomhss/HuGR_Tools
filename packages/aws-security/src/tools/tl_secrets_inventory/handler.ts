import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsSecurityProvider } from "../../adapter/client.js";
import type { SecretsInventoryParams } from "./schema.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { ListSecretsCommand } from "@aws-sdk/client-secrets-manager";

export const secretsInventoryHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<AwsSecurityProvider>): Promise<ToolResult> => {
  const params = rawParams as SecretsInventoryParams;
  const resp = await ctx.provider.secrets.send(new ListSecretsCommand({ MaxResults: params.limit ?? 50 }));
  const secrets = resp.SecretList ?? [];
  if (secrets.length === 0) throw noDataError("secrets", "Secrets Manager");

  const headers = ["Name", "LastAccessed", "Rotation", "LastRotated", "LastChanged"];
  const rows = secrets.map(s => ({
    Name: sanitizeForOutput(s.Name ?? ""),
    LastAccessed: sanitizeForOutput(s.LastAccessedDate?.toISOString() ?? "never"),
    Rotation: s.RotationEnabled ? "YES" : "NO",
    LastRotated: sanitizeForOutput(s.LastRotatedDate?.toISOString() ?? "never"),
    LastChanged: sanitizeForOutput(s.LastChangedDate?.toISOString() ?? ""),
  }));

  const content = `## Secrets Inventory (${rows.length})\n\n${formatCSV(headers, rows)}`;
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, rows.length, rows.length, 0);
  return { content: trimmed, hints: ["Use tl_secrets_rotation_compliance for rotation audit", "Use tl_secrets_policy_analyzer for policy analysis"], pagination };
};
