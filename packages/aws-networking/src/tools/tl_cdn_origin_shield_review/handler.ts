import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsNetworkingProvider } from "../../adapter/client.js";
import type { CdnOriginShieldReviewParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { validateRequiredString } from "../../formatter/errors.js";
import { GetDistributionCommand } from "@aws-sdk/client-cloudfront";

export const cdnOriginShieldReviewHandler = async (params: CdnOriginShieldReviewParams, ctx: ToolContext<AwsNetworkingProvider>): Promise<ToolResult> => {
  validateRequiredString(params as Record<string, unknown>, "distribution_id");

  const resp = await ctx.provider.cloudfront.send(
    new GetDistributionCommand({ Id: params.distribution_id }),
  );
  const dist = resp.Distribution;
  const origins = dist?.DistributionConfig?.Origins?.Items ?? [];

  const sections: string[] = [];
  sections.push(`## Origin Shield Review: ${sanitizeForOutput(dist?.Id ?? "")}`);
  sections.push(`Status: ${sanitizeForOutput(dist?.Status ?? "unknown")}`);

  for (const origin of origins) {
    const oId = sanitizeForOutput(origin.Id ?? "");
    const domain = sanitizeForOutput(origin.DomainName ?? "");
    const shield = origin.OriginShield;
    const shieldEnabled = shield?.Enabled ? "ENABLED" : "DISABLED";
    const shieldRegion = sanitizeForOutput(shield?.OriginShieldRegion ?? "N/A");
    sections.push(`\n  Origin: ${oId} (${domain})`);
    sections.push(`  Origin Shield: ${shieldEnabled} — Region: ${shieldRegion}`);
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_cdn_distribution_review for full distribution details"], pagination };
};
