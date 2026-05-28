import type { ToolHandler } from "../../server.js";
import type { BucketLocationParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { validateRequiredString } from "../../formatter/errors.js";
import { GetBucketLocationCommand } from "@aws-sdk/client-s3";

export const bucketLocationHandler: ToolHandler = async (rawParams, ctx) => {
  const params = rawParams as unknown as BucketLocationParams;
  validateRequiredString(rawParams, "bucket", "Bucket name");

  const response = await ctx.aws.send(new GetBucketLocationCommand({ Bucket: params.bucket }));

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
