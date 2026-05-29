import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { S3Provider } from "../../adapter/client.js";
import type { BucketLifecycleParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { validateRequiredString } from "../../formatter/errors.js";
import { GetBucketLifecycleConfigurationCommand } from "@aws-sdk/client-s3";

export const bucketLifecycleHandler = async (
  params: BucketLifecycleParams,
  ctx: ToolContext<S3Provider>,
): Promise<ToolResult> => {
  validateRequiredString(params as unknown as Record<string, unknown>, "bucket", "Bucket name");

  let rules;
  try {
    const response = await ctx.provider.s3.send(new GetBucketLifecycleConfigurationCommand({ Bucket: params.bucket }));
    rules = response.Rules ?? [];
  } catch (err: unknown) {
    const error = err as Error;
    if (error.name === "NoSuchLifecycleConfiguration" || error.message?.includes("NoSuchLifecycleConfiguration")) {
      return {
        content: `## Bucket Lifecycle\nBucket: ${sanitizeForOutput(params.bucket)}\n\nNo lifecycle configuration found.\nObjects will accumulate indefinitely without automatic cleanup or transitions.`,
        hints: [
          "Consider adding lifecycle rules to transition old objects to cheaper storage classes",
          "Use lifecycle rules to expire incomplete multipart uploads (saves cost)",
        ],
      };
    }
    throw err;
  }

  const sections: string[] = [];
  sections.push(`## Bucket Lifecycle`);
  sections.push(`Bucket: ${sanitizeForOutput(params.bucket)}`);
  sections.push(`Rules: ${rules.length}`);
  sections.push("");

  const headers = ["ID", "Status", "Prefix", "Transitions", "Expiration"];
  const rows = rules.map(r => {
    const transitions = (r.Transitions ?? [])
      .map(t => `${t.StorageClass ?? "?"}@${t.Days ?? "?"}d`)
      .join("; ");
    const expiration = r.Expiration?.Days
      ? `${r.Expiration.Days}d`
      : r.Expiration?.Date
        ? r.Expiration.Date.toISOString().slice(0, 10)
        : "none";

    return {
      ID: sanitizeForOutput(r.ID ?? "unnamed"),
      Status: sanitizeForOutput(r.Status ?? ""),
      Prefix: sanitizeForOutput(r.Filter?.Prefix ?? r.Prefix ?? "*"),
      Transitions: sanitizeForOutput(transitions || "none"),
      Expiration: sanitizeForOutput(expiration),
    };
  });

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, rules.length, rules.length, 0);

  const hints: string[] = [
    "Lifecycle rules can transition objects to Glacier, Glacier Deep Archive, or Intelligent-Tiering",
    "Use tl_bucket_versioning to check if versioning is enabled (lifecycle can expire old versions)",
    "Consider AbortIncompleteMultipartUpload rules to clean up orphaned multipart uploads",
  ];

  return { content: trimmed, hints, pagination };
};
