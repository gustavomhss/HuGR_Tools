import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { S3Provider } from "../../adapter/client.js";
import type { BucketLoggingParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { validateRequiredString } from "../../formatter/errors.js";
import { GetBucketLoggingCommand } from "@aws-sdk/client-s3";

export const bucketLoggingHandler = async (
  params: BucketLoggingParams,
  ctx: ToolContext<S3Provider>,
): Promise<ToolResult> => {
  validateRequiredString(params as unknown as Record<string, unknown>, "bucket", "Bucket name");

  const response = await ctx.provider.s3.send(new GetBucketLoggingCommand({ Bucket: params.bucket }));

  const logging = response.LoggingEnabled;

  const sections: string[] = [];
  sections.push(`## Bucket Logging`);
  sections.push(`Bucket: ${sanitizeForOutput(params.bucket)}`);

  if (logging) {
    sections.push(`Status: Enabled`);
    sections.push(`Target bucket: ${sanitizeForOutput(logging.TargetBucket ?? "N/A")}`);
    sections.push(`Target prefix: ${sanitizeForOutput(logging.TargetPrefix ?? "")}`);
  } else {
    sections.push(`Status: Disabled`);
    sections.push("");
    sections.push("WARNING: Access logging is not enabled. You have no audit trail for bucket access.");
  }

  const content = sections.join("\n");

  const hints: string[] = [
    ...(logging
      ? ["Logging is enabled. Check the target bucket for access logs."]
      : [
          "RECOMMENDATION: Enable server access logging for compliance and security auditing.",
          "Consider using AWS CloudTrail for S3 data events as an alternative or supplement.",
        ]),
  ];

  return { content, hints };
};
