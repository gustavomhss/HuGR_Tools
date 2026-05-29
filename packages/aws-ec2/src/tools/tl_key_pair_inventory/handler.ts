import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { EC2Provider } from "../../adapter/client.js";
import type { KeyPairInventoryParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { DescribeKeyPairsCommand } from "@aws-sdk/client-ec2";

export const keyPairInventoryHandler = async (
  rawParams: KeyPairInventoryParams,
  ctx: ToolContext<EC2Provider>,
): Promise<ToolResult> => {
  const params = rawParams;

  const response = await ctx.provider.ec2.send(new DescribeKeyPairsCommand({
    KeyNames: params.key_names,
    IncludePublicKey: true,
  }));

  const keyPairs = response.KeyPairs ?? [];
  if (keyPairs.length === 0) {
    throw noDataError("key pairs", "this account/region");
  }

  const typeCounts: Record<string, number> = {};
  for (const kp of keyPairs) {
    const t = kp.KeyType ?? "unknown";
    typeCounts[t] = (typeCounts[t] ?? 0) + 1;
  }

  const sections: string[] = [];
  sections.push(`## Key Pairs (${keyPairs.length})`);
  sections.push("");

  sections.push("Type Distribution:");
  for (const [t, count] of Object.entries(typeCounts)) {
    sections.push(`  ${t}: ${count}`);
  }
  sections.push("");

  const headers = ["Name", "KeyPairID", "Type", "Fingerprint", "Created"];
  const rows = keyPairs.map(kp => ({
    Name: sanitizeForOutput(kp.KeyName ?? ""),
    KeyPairID: sanitizeForOutput(kp.KeyPairId ?? ""),
    Type: sanitizeForOutput(kp.KeyType ?? ""),
    Fingerprint: sanitizeForOutput((kp.KeyFingerprint ?? "").slice(0, 30)),
    Created: sanitizeForOutput(kp.CreateTime?.toISOString().slice(0, 10) ?? ""),
  }));
  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, keyPairs.length, keyPairs.length, 0);

  const hints: string[] = [
    "Use tl_instance_inventory to see which instances use each key pair",
    "Consider using EC2 Instance Connect or SSM Session Manager instead of SSH key pairs",
  ];

  return { content: trimmed, hints };
};
