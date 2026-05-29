import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { S3Provider } from "../../adapter/client.js";
import type { BucketReplicationParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { validateRequiredString } from "../../formatter/errors.js";
import { GetBucketReplicationCommand } from "@aws-sdk/client-s3";

export const bucketReplicationHandler = async (
  params: BucketReplicationParams,
  ctx: ToolContext<S3Provider>,
): Promise<ToolResult> => {
  validateRequiredString(params as unknown as Record<string, unknown>, "bucket", "Bucket name");

  let config;
  try {
    const response = await ctx.provider.s3.send(new GetBucketReplicationCommand({ Bucket: params.bucket }));
    config = response.ReplicationConfiguration;
  } catch (err: unknown) {
    const error = err as Error;
    if (error.name === "ReplicationConfigurationNotFoundError" || error.message?.includes("ReplicationConfigurationNotFound")) {
      return {
        content: `## Bucket Replication\nBucket: ${sanitizeForOutput(params.bucket)}\n\nNo replication configuration found.`,
        hints: [
          "Cross-region replication (CRR) provides disaster recovery and lower latency",
          "Same-region replication (SRR) is useful for log aggregation and compliance",
          "Versioning must be enabled on both source and destination buckets",
        ],
      };
    }
    throw err;
  }

  const rules = config?.Rules ?? [];
  const role = config?.Role ?? "N/A";

  const sections: string[] = [];
  sections.push(`## Bucket Replication`);
  sections.push(`Bucket: ${sanitizeForOutput(params.bucket)}`);
  sections.push(`IAM Role: ${sanitizeForOutput(role).slice(0, 80)}`);
  sections.push(`Rules: ${rules.length}`);
  sections.push("");

  if (rules.length > 0) {
    const headers = ["ID", "Status", "Prefix", "Destination", "StorageClass"];
    const rows = rules.map(r => ({
      ID: sanitizeForOutput(r.ID ?? "unnamed"),
      Status: sanitizeForOutput(r.Status ?? ""),
      Prefix: sanitizeForOutput(r.Filter?.Prefix ?? r.Prefix ?? "*"),
      Destination: sanitizeForOutput(r.Destination?.Bucket ?? "N/A").slice(0, 50),
      StorageClass: sanitizeForOutput(r.Destination?.StorageClass ?? "same"),
    }));
    sections.push(formatCSV(headers, rows));
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, rules.length, rules.length, 0);

  const hints: string[] = [
    "Ensure destination bucket also has versioning enabled",
    "Check IAM role has permission to replicate to destination",
  ];

  return { content: trimmed, hints, pagination };
};
