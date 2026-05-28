import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsAuditProvider } from "../../adapter/client.js";
import type { AuditTrailHealthParams } from "./schema.js";
import { validateRequiredString, noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { DescribeTrailsCommand, GetTrailStatusCommand } from "@aws-sdk/client-cloudtrail";

export const auditTrailHealthHandler = async (rawParams: AuditTrailHealthParams, ctx: ToolContext<AwsAuditProvider>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "trail_name");
  const params = rawParams as unknown as AuditTrailHealthParams;

  const [rTrail, rStatus] = await Promise.allSettled([
    ctx.provider.cloudtrail.send(new DescribeTrailsCommand({ trailNameList: [params.trail_name] })),
    ctx.provider.cloudtrail.send(new GetTrailStatusCommand({ Name: params.trail_name })),
  ]);

  if (rTrail.status === "rejected") {
    const err = rTrail.reason as Error;
    if (err.name === "TrailNotFoundException" || err.name === "ResourceNotFoundException") {
      throw noDataError(params.trail_name, "CloudTrail trails");
    }
    throw err;
  }

  const trails = rTrail.value.trailList ?? [];
  if (trails.length === 0) throw noDataError(params.trail_name, "CloudTrail trails");

  const trail = trails[0]!;
  const status = rStatus.status === "fulfilled" ? rStatus.value : null;

  const sections: string[] = [];
  sections.push(`## Trail Health: ${sanitizeForOutput(trail.Name ?? params.trail_name)}`);
  sections.push(`Region: ${sanitizeForOutput(trail.HomeRegion ?? "unknown")} | MultiRegion: ${trail.IsMultiRegionTrail ? "YES" : "NO"}`);
  sections.push(`S3 Bucket: ${sanitizeForOutput(trail.S3BucketName ?? "N/A")} | Log Validation: ${trail.LogFileValidationEnabled ? "YES" : "NO"}`);

  sections.push("");
  sections.push("## Logging Status");
  sections.push(`Logging: ${status?.IsLogging ? "ACTIVE" : "STOPPED"}`);
  if (status?.LatestDeliveryTime) {
    sections.push(`Last Delivery: ${sanitizeForOutput(status.LatestDeliveryTime.toISOString())}`);
  }
  if (status?.LatestDeliveryError) {
    sections.push(`Delivery Error: ${sanitizeForOutput(status.LatestDeliveryError)}`);
  }
  if (status?.LatestNotificationError) {
    sections.push(`Notification Error: ${sanitizeForOutput(status.LatestNotificationError)}`);
  }
  if (status?.StartLoggingTime) {
    sections.push(`Logging Since: ${sanitizeForOutput(status.StartLoggingTime.toISOString())}`);
  }

  sections.push("");
  sections.push("## Health Assessment");
  const risks: string[] = [];
  if (!status?.IsLogging) risks.push("CRITICAL: Trail is NOT logging events");
  if (status?.LatestDeliveryError) risks.push("Delivery errors detected");
  if (!trail.LogFileValidationEnabled) risks.push("Log file validation is disabled");
  if (!trail.IsMultiRegionTrail) risks.push("Single-region trail — may miss cross-region events");

  if (risks.length === 0) {
    sections.push("Health: GOOD");
  } else {
    sections.push(`Health: ${!status?.IsLogging ? "CRITICAL" : "NEEDS ATTENTION"}`);
    for (const r of risks) sections.push(`  - ${r}`);
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

  const hints: string[] = [
    "Use tl_trail_event_selectors for event filtering configuration",
    "Use tl_security_event_investigation for recent suspicious events",
    ...(!status?.IsLogging ? ["CRITICAL: Enable logging immediately with StartLogging API"] : []),
  ];

  return { content: trimmed, hints, pagination };
};
