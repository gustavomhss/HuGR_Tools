import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsSecurityProvider } from "../../adapter/client.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { ListKeysCommand, DescribeKeyCommand, GetKeyRotationStatusCommand } from "@aws-sdk/client-kms";

export const encryptionKeyAuditHandler = async (_rawParams: Record<string, unknown>, ctx: ToolContext<AwsSecurityProvider>): Promise<ToolResult> => {
  const resp = await ctx.provider.kms.send(new ListKeysCommand({ Limit: 50 }));
  const keys = resp.Keys ?? [];
  if (keys.length === 0) throw noDataError("KMS keys", "KMS");

  const results = await Promise.allSettled(keys.map(async k => {
    const [desc, rot] = await Promise.all([
      ctx.provider.kms.send(new DescribeKeyCommand({ KeyId: k.KeyId! })),
      ctx.provider.kms.send(new GetKeyRotationStatusCommand({ KeyId: k.KeyId! })).catch(() => ({ KeyRotationEnabled: false })),
    ]);
    return { meta: desc.KeyMetadata, rotation: rot.KeyRotationEnabled };
  }));

  const headers = ["KeyId", "State", "Manager", "RotationEnabled", "Created"];
  const rows: Record<string, string>[] = [];
  let noRotation = 0;
  for (const r of results) {
    if (r.status === "fulfilled") {
      const m = r.value.meta;
      if (m?.KeyManager === "CUSTOMER" && !r.value.rotation) noRotation++;
      rows.push({ KeyId: sanitizeForOutput(m?.KeyId ?? ""), State: sanitizeForOutput(m?.KeyState ?? ""), Manager: sanitizeForOutput(m?.KeyManager ?? ""), RotationEnabled: r.value.rotation ? "YES" : "NO", Created: sanitizeForOutput(m?.CreationDate?.toISOString() ?? "") });
    }
  }

  const content = `## Encryption Key Audit (${rows.length} keys)\nCustomer keys without rotation: ${noRotation}\n\n${formatCSV(headers, rows)}`;
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, rows.length, rows.length, 0);
  return { content: trimmed, hints: ["Use tl_kms_key_policy_analyzer for policy review", ...(noRotation > 0 ? [`WARNING: ${noRotation} customer keys have rotation disabled`] : [])], pagination };
};
