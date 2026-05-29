import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { S3Provider } from "../../adapter/client.js";
import type { BucketLocationParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { validateRequiredString } from "../../formatter/errors.js";
import { GetBucketLocationCommand } from "@aws-sdk/client-s3";

export const bucketLocationHandler = async (
  params: BucketLocationParams,
  ctx: ToolContext<S3Provider>,
): Promise<ToolResult> => {
  validateRequiredString(params as unknown as Record<string, unknown>, "bucket", "Bucket name");

  const response = await ctx.provider.s3.send(new GetBucketLocationCommand({ Bucket: params.bucket }));

  // AWS returns null/empty for us-east-1
  const region = response.LocationConstraint ?? "us-east-1";

  const content = [
    `## Bucket Location`,
    `Bucket: ${sanitizeForOutput(params.bucket)}`,
    `Region: ${sanitizeForOutput(region)}`,
  ].join("\n");

  return {
    content,
    hints: [
      "Ensure your S3 client uses the same region as the bucket for optimal performance",
      "Cross-region access incurs additional latency and data transfer costs",
    ],
  };
};
