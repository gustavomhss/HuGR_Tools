import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsNetworkingProvider } from "../../adapter/client.js";
import type { CdnInvalidationTrackerParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { validateRequiredString } from "../../formatter/errors.js";
import { ListInvalidationsCommand } from "@aws-sdk/client-cloudfront";

export const cdnInvalidationTrackerHandler = async (params: CdnInvalidationTrackerParams, ctx: ToolContext<AwsNetworkingProvider>): Promise<ToolResult> => {
  validateRequiredString(params as Record<string, unknown>, "distribution_id");

  const resp = await ctx.provider.cloudfront.send(
    new ListInvalidationsCommand({ DistributionId: params.distribution_id }),
  );
  const items = resp.InvalidationList?.Items ?? [];

  const sections: string[] = [];
  sections.push(`## CDN Invalidation Tracker (${items.length} invalidations)`);

  for (const inv of items) {
    const id = sanitizeForOutput(inv.Id ?? "");
    const status = sanitizeForOutput(inv.Status ?? "unknown");
    const created = inv.CreateTime ? inv.CreateTime.toISOString().slice(0, 19) : "unknown";
    sections.push(`  ${id} — ${status} (${created})`);
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_cdn_distribution_review for full distribution overview"], pagination };
};
