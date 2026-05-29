import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { S3Provider } from "../../adapter/client.js";
import type { BucketWebsiteParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { validateRequiredString } from "../../formatter/errors.js";
import { GetBucketWebsiteCommand } from "@aws-sdk/client-s3";

export const bucketWebsiteHandler = async (
  params: BucketWebsiteParams,
  ctx: ToolContext<S3Provider>,
): Promise<ToolResult> => {
  validateRequiredString(params as unknown as Record<string, unknown>, "bucket", "Bucket name");

  let response;
  try {
    response = await ctx.provider.s3.send(new GetBucketWebsiteCommand({ Bucket: params.bucket }));
  } catch (err: unknown) {
    const error = err as Error;
    if (error.name === "NoSuchWebsiteConfiguration" || error.message?.includes("NoSuchWebsiteConfiguration")) {
      return {
        content: `## Bucket Website\nBucket: ${sanitizeForOutput(params.bucket)}\n\nNo static website hosting configured.`,
        hints: ["This bucket is not configured for static website hosting."],
      };
    }
    throw err;
  }

  const sections: string[] = [];
  sections.push(`## Bucket Website`);
  sections.push(`Bucket: ${sanitizeForOutput(params.bucket)}`);

  if (response.RedirectAllRequestsTo) {
    sections.push(`Redirect all requests to: ${sanitizeForOutput(response.RedirectAllRequestsTo.HostName ?? "")} (${sanitizeForOutput(response.RedirectAllRequestsTo.Protocol ?? "http")})`);
  } else {
    sections.push(`Index document: ${sanitizeForOutput(response.IndexDocument?.Suffix ?? "N/A")}`);
    sections.push(`Error document: ${sanitizeForOutput(response.ErrorDocument?.Key ?? "N/A")}`);

    const routingRules = response.RoutingRules ?? [];
    if (routingRules.length > 0) {
      sections.push(`Routing rules: ${routingRules.length}`);
    }
  }

  const content = sections.join("\n");

  const hints: string[] = [
    "Static website hosting makes the bucket publicly accessible via HTTP",
    "Consider using CloudFront + S3 origin access control instead for HTTPS and caching",
    "Use tl_public_access_block to verify public access settings",
  ];

  return { content, hints };
};
