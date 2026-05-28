import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsAuditProvider } from "../../adapter/client.js";
import type { TrailListOverviewParams } from "./schema.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { DescribeTrailsCommand } from "@aws-sdk/client-cloudtrail";

export const trailListOverviewHandler = async (rawParams: TrailListOverviewParams, ctx: ToolContext<AwsAuditProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as TrailListOverviewParams;
  const includeShadow = params.include_shadow_trails ?? false;

  const resp = await ctx.provider.cloudtrail.send(new DescribeTrailsCommand({ includeShadowTrails: includeShadow }));
  const trails = resp.trailList ?? [];

  if (trails.length === 0) {
    throw noDataError("trails", "CloudTrail account");
  }

  const headers = ["Trail", "HomeRegion", "MultiRegion", "OrgTrail", "S3Bucket", "LogValidation"];
  const rows: Record<string, string>[] = [];

  for (const t of trails) {
    rows.push({
      Trail: sanitizeForOutput(t.Name ?? ""),
      HomeRegion: sanitizeForOutput(t.HomeRegion ?? ""),
      MultiRegion: t.IsMultiRegionTrail ? "YES" : "NO",
      OrgTrail: t.IsOrganizationTrail ? "YES" : "NO",
      S3Bucket: sanitizeForOutput(t.S3BucketName ?? "N/A"),
      LogValidation: t.LogFileValidationEnabled ? "YES" : "NO",
    });
  }

  const content = `## CloudTrail Trails (${rows.length})\n\n${formatCSV(headers, rows)}`;
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, rows.length, rows.length, 0);

  const hints: string[] = [
    "Use tl_audit_trail_health for detailed health status of a specific trail",
    "Use tl_trail_event_selectors for event filtering configuration",
  ];

  return { content: trimmed, hints, pagination };
};
