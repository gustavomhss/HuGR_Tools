import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsSecurityProvider } from "../../adapter/client.js";
import type { KmsKeyInventoryParams } from "./schema.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { ListKeysCommand, DescribeKeyCommand } from "@aws-sdk/client-kms";

export const kmsKeyInventoryHandler = async (rawParams: KmsKeyInventoryParams, ctx: ToolContext<AwsSecurityProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as KmsKeyInventoryParams;
  const resp = await ctx.provider.kms.send(new ListKeysCommand({ Limit: params.limit ?? 50 }));
  const keys = resp.Keys ?? [];
  if (keys.length === 0) throw noDataError("KMS keys", "KMS");

  const details = await Promise.allSettled(keys.map(k => ctx.provider.kms.send(new DescribeKeyCommand({ KeyId: k.KeyId! }))));
  const headers = ["KeyId", "Description", "State", "Manager", "Spec"];
  const rows: Record<string, string>[] = [];
  for (let i = 0; i < keys.length; i++) {
    const d = details[i];
    if (d?.status === "fulfilled") {
      const m = d.value.KeyMetadata;
      rows.push({ KeyId: sanitizeForOutput(m?.KeyId ?? ""), Description: sanitizeForOutput(m?.Description ?? ""), State: sanitizeForOutput(m?.KeyState ?? ""), Manager: sanitizeForOutput(m?.KeyManager ?? ""), Spec: sanitizeForOutput(m?.KeySpec ?? "") });
    }
  }
  const content = `## KMS Keys (${rows.length})\n\n${formatCSV(headers, rows)}`;
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, rows.length, rows.length, 0);
  return { content: trimmed, hints: ["Use tl_kms_key_policy_analyzer for key policy analysis", "Use tl_encryption_key_audit for rotation status"], pagination };
};
