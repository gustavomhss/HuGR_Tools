import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsSecurityProvider } from "../../adapter/client.js";
import type { KmsKeyPolicyAnalyzerParams } from "./schema.js";
import { validateRequiredString, noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { GetKeyPolicyCommand, DescribeKeyCommand } from "@aws-sdk/client-kms";

export const kmsKeyPolicyAnalyzerHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<AwsSecurityProvider>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "key_id");
  const params = rawParams as KmsKeyPolicyAnalyzerParams;

  const [rKey, rPolicy] = await Promise.allSettled([
    ctx.provider.kms.send(new DescribeKeyCommand({ KeyId: params.key_id })),
    ctx.provider.kms.send(new GetKeyPolicyCommand({ KeyId: params.key_id, PolicyName: "default" })),
  ]);

  if (rKey.status === "rejected") {
    const err = rKey.reason as Error;
    if (err.name === "NotFoundException" || err.name === "ResourceNotFoundException") throw noDataError(params.key_id, "KMS keys");
    throw err;
  }

  const meta = rKey.value.KeyMetadata;
  const policyStr = rPolicy.status === "fulfilled" ? rPolicy.value.Policy ?? "{}" : "{}";

  const sections: string[] = [];
  sections.push(`## KMS Key Policy: ${sanitizeForOutput(meta?.KeyId ?? params.key_id)}`);
  sections.push(`State: ${sanitizeForOutput(meta?.KeyState ?? "")} | Manager: ${sanitizeForOutput(meta?.KeyManager ?? "")}`);

  let policy: { Statement?: Array<{ Sid?: string; Effect?: string; Principal?: unknown; Action?: unknown }> } = {};
  try { policy = JSON.parse(policyStr) as typeof policy; } catch { /* ignore */ }

  const statements = policy.Statement ?? [];
  sections.push("");
  sections.push(`## Policy Statements (${statements.length})`);
  const risks: string[] = [];
  for (const st of statements) {
    const principal = typeof st.Principal === "string" ? st.Principal : JSON.stringify(st.Principal ?? {});
    sections.push(`  ${sanitizeForOutput(st.Sid ?? "unnamed")}: ${sanitizeForOutput(st.Effect ?? "")} | Principal: ${sanitizeForOutput(principal)}`);
    if (principal === "*" || principal.includes('"*"')) risks.push(`Statement ${sanitizeForOutput(st.Sid ?? "")} grants access to all principals (*)`);
  }

  if (risks.length > 0) {
    sections.push("");
    sections.push("## Risks");
    for (const r of risks) sections.push(`  - ${r}`);
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_kms_key_inventory for key overview", "Use tl_encryption_key_audit for rotation compliance"], pagination };
};
