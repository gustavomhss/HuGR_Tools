import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { S3Provider } from "../../adapter/client.js";
import type { BucketEncryptionParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { validateRequiredString } from "../../formatter/errors.js";
import { GetBucketEncryptionCommand } from "@aws-sdk/client-s3";

export const bucketEncryptionHandler = async (
  params: BucketEncryptionParams,
  ctx: ToolContext<S3Provider>,
): Promise<ToolResult> => {
  validateRequiredString(params as unknown as Record<string, unknown>, "bucket", "Bucket name");

  let rules;
  try {
    const response = await ctx.provider.s3.send(new GetBucketEncryptionCommand({ Bucket: params.bucket }));
    rules = response.ServerSideEncryptionConfiguration?.Rules ?? [];
  } catch (err: unknown) {
    const error = err as Error;
    if (error.name === "ServerSideEncryptionConfigurationNotFoundError" || error.message?.includes("encryption configuration was not found")) {
      return {
        content: `## Bucket Encryption\nBucket: ${sanitizeForOutput(params.bucket)}\n\nNo server-side encryption configuration found.\nWARNING: Objects may be stored unencrypted.`,
        hints: [
          "CRITICAL: No default encryption configured. Enable SSE-S3 or SSE-KMS.",
          "AWS now enables SSE-S3 by default for new buckets (since Jan 2023).",
        ],
      };
    }
    throw err;
  }

  const sections: string[] = [];
  sections.push(`## Bucket Encryption`);
  sections.push(`Bucket: ${sanitizeForOutput(params.bucket)}`);
  sections.push(`Rules: ${rules.length}`);
  sections.push("");

  for (const rule of rules) {
    const sse = rule.ApplyServerSideEncryptionByDefault;
    if (sse) {
      const algo = sse.SSEAlgorithm ?? "N/A";
      sections.push(`Algorithm: ${sanitizeForOutput(algo)}`);
      if (sse.KMSMasterKeyID) {
        sections.push(`KMS Key: ${sanitizeForOutput(sse.KMSMasterKeyID)}`);
      }
      sections.push(`Bucket Key Enabled: ${rule.BucketKeyEnabled ? "yes" : "no"}`);
    }
  }

  const content = sections.join("\n");

  const hints: string[] = [
    "SSE-S3 (AES256) is the free default. SSE-KMS provides audit trail via CloudTrail.",
    "Enable Bucket Key to reduce KMS API costs by up to 99%.",
  ];

  return { content, hints };
};
