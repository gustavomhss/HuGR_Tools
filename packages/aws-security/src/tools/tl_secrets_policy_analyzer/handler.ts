import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsSecurityProvider } from "../../adapter/client.js";
import type { SecretsPolicyAnalyzerParams } from "./schema.js";
import { validateRequiredString, noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { GetResourcePolicyCommand, DescribeSecretCommand } from "@aws-sdk/client-secrets-manager";

export const secretsPolicyAnalyzerHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<AwsSecurityProvider>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "secret_id");
  const params = rawParams as SecretsPolicyAnalyzerParams;

  const [rSecret, rPolicy] = await Promise.allSettled([
    ctx.provider.secrets.send(new DescribeSecretCommand({ SecretId: params.secret_id })),
    ctx.provider.secrets.send(new GetResourcePolicyCommand({ SecretId: params.secret_id })),
  ]);

  if (rSecret.status === "rejected") {
    const err = rSecret.reason as Error;
    if (err.name === "ResourceNotFoundException") throw noDataError(params.secret_id, "Secrets Manager");
    throw err;
  }

  const secret = rSecret.value;
  const policyStr = rPolicy.status === "fulfilled" ? rPolicy.value.ResourcePolicy ?? null : null;

  const sections: string[] = [];
  sections.push(`## Secret Policy: ${sanitizeForOutput(secret.Name ?? params.secret_id)}`);
  sections.push(`Rotation: ${secret.RotationEnabled ? "YES" : "NO"}`);

  if (!policyStr) {
    sections.push("");
    sections.push("No resource-based policy attached to this secret.");
    sections.push("Access is governed solely by IAM identity-based policies.");
  } else {
    let policy: { Statement?: Array<{ Sid?: string; Effect?: string; Principal?: unknown; Action?: unknown }> } = {};
    try { policy = JSON.parse(policyStr) as typeof policy; } catch { /* ignore */ }
    const statements = policy.Statement ?? [];
    sections.push("");
    sections.push(`## Policy Statements (${statements.length})`);
    for (const st of statements) {
      const principal = typeof st.Principal === "string" ? st.Principal : JSON.stringify(st.Principal ?? {});
      sections.push(`  ${sanitizeForOutput(st.Sid ?? "")}: ${sanitizeForOutput(st.Effect ?? "")} | Principal: ${sanitizeForOutput(principal)}`);
    }
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_secrets_inventory for all secrets", "Use tl_secrets_rotation_compliance for rotation audit"], pagination };
};
