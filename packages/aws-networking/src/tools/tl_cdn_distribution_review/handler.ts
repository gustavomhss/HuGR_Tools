import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsNetworkingProvider } from "../../adapter/client.js";
import type { CdnDistributionReviewParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { ListDistributionsCommand } from "@aws-sdk/client-cloudfront";

export const cdnDistributionReviewHandler = async (params: CdnDistributionReviewParams, ctx: ToolContext<AwsNetworkingProvider>): Promise<ToolResult> => {
  const resp = await ctx.provider.cloudfront.send(new ListDistributionsCommand({ MaxItems: params.max_items ?? 50 }));
  const dists = resp.DistributionList?.Items ?? [];
  if (dists.length === 0) throw noDataError("CloudFront distributions", "this account/region");

  const sections: string[] = [];
  sections.push(`## CloudFront Distributions (${dists.length})`);
  for (const d of dists) {
    const id = sanitizeForOutput(d.Id ?? "");
    const domain = sanitizeForOutput(d.DomainName ?? "");
    const status = sanitizeForOutput(d.Status ?? "");
    const protocol = sanitizeForOutput(d.DefaultCacheBehavior?.ViewerProtocolPolicy ?? "");
    sections.push(`  ${id}: ${domain} — ${status} (${protocol})`);
  }
  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_cdn_origin_shield_review for origin shield details"], pagination };
};
