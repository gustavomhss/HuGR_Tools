import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { S3Provider } from "../../adapter/client.js";
import type { BucketVersioningParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { validateRequiredString } from "../../formatter/errors.js";
import { GetBucketVersioningCommand } from "@aws-sdk/client-s3";

export const bucketVersioningHandler = async (
  params: BucketVersioningParams,
  ctx: ToolContext<S3Provider>,
): Promise<ToolResult> => {
  validateRequiredString(params as unknown as Record<string, unknown>, "bucket", "Bucket name");

  const response = await ctx.provider.s3.send(new GetBucketVersioningCommand({ Bucket: params.bucket }));

  const status = response.Status ?? "Not enabled";
  const mfaDelete = response.MFADelete ?? "Disabled";

  const sections: string[] = [];
  sections.push(`## Bucket Versioning`);
  sections.push(`Bucket: ${sanitizeForOutput(params.bucket)}`);
  sections.push(`Status: ${sanitizeForOutput(status)}`);
  sections.push(`MFA Delete: ${sanitizeForOutput(mfaDelete)}`);

  if (status !== "Enabled") {
    sections.push("");
    sections.push("WARNING: Versioning is not enabled. Deleted or overwritten objects cannot be recovered.");
  }

  const content = sections.join("\n");

  const hints: string[] = [
    "Enable versioning to protect against accidental deletes and overwrites",
    "MFA Delete adds an extra layer of protection requiring MFA for version deletions",
    "Use tl_bucket_lifecycle to check if lifecycle rules manage old versions",
    ...(status !== "Enabled" ? ["RECOMMENDATION: Enable versioning for data protection."] : []),
  ];

  return { content, hints };
};
