import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { S3Provider } from "../../adapter/client.js";
import type { PublicAccessBlockParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { validateRequiredString } from "../../formatter/errors.js";
import { GetPublicAccessBlockCommand } from "@aws-sdk/client-s3";

export const publicAccessBlockHandler = async (
  params: PublicAccessBlockParams,
  ctx: ToolContext<S3Provider>,
): Promise<ToolResult> => {
  validateRequiredString(params as unknown as Record<string, unknown>, "bucket", "Bucket name");

  let config;
  try {
    const response = await ctx.provider.s3.send(new GetPublicAccessBlockCommand({ Bucket: params.bucket }));
    config = response.PublicAccessBlockConfiguration;
  } catch (err: unknown) {
    const error = err as Error;
    if (error.name === "NoSuchPublicAccessBlockConfiguration" || error.message?.includes("NoSuchPublicAccessBlockConfiguration")) {
      return {
        content: `## Public Access Block\nBucket: ${sanitizeForOutput(params.bucket)}\n\nNo public access block configured.\nCRITICAL: This bucket has NO public access protections at the bucket level.`,
        hints: [
          "CRITICAL: Enable all four public access block settings immediately.",
          "Without public access block, bucket policies and ACLs can grant public access.",
        ],
      };
    }
    throw err;
  }

  const blockAcls = config?.BlockPublicAcls ?? false;
  const ignoreAcls = config?.IgnorePublicAcls ?? false;
  const blockPolicy = config?.BlockPublicPolicy ?? false;
  const restrictBuckets = config?.RestrictPublicBuckets ?? false;
  const allBlocked = blockAcls && ignoreAcls && blockPolicy && restrictBuckets;
  const disabledCount = [blockAcls, ignoreAcls, blockPolicy, restrictBuckets].filter(b => !b).length;

  const sections: string[] = [];
  sections.push(`## Public Access Block`);
  sections.push(`Bucket: ${sanitizeForOutput(params.bucket)}`);
  sections.push("");
  sections.push(`BlockPublicAcls: ${blockAcls ? "ON" : "OFF"}`);
  sections.push(`IgnorePublicAcls: ${ignoreAcls ? "ON" : "OFF"}`);
  sections.push(`BlockPublicPolicy: ${blockPolicy ? "ON" : "OFF"}`);
  sections.push(`RestrictPublicBuckets: ${restrictBuckets ? "ON" : "OFF"}`);

  if (allBlocked) {
    sections.push("");
    sections.push("All public access protections are ENABLED.");
  } else {
    sections.push("");
    sections.push(`WARNING: ${disabledCount} of 4 public access protections are DISABLED.`);
  }

  const content = sections.join("\n");

  const hints: string[] = [
    ...(allBlocked
      ? ["All public access block settings are enabled. This is the recommended configuration."]
      : [
          `WARNING: ${disabledCount} setting(s) are disabled. This may allow public access.`,
          "Enable all four settings to fully block public access.",
        ]),
    "Use tl_bucket_policy and tl_bucket_acl to review specific access grants",
  ];

  return { content, hints };
};
