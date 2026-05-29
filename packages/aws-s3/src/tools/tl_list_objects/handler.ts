import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { S3Provider } from "../../adapter/client.js";
import type { ListObjectsParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError, validateRequiredString } from "../../formatter/errors.js";
import { ListObjectsV2Command } from "@aws-sdk/client-s3";

function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  const val = bytes / Math.pow(1024, i);
  return `${val.toFixed(i > 0 ? 1 : 0)} ${units[i]}`;
}

export const listObjectsHandler = async (
  params: ListObjectsParams,
  ctx: ToolContext<S3Provider>,
): Promise<ToolResult> => {
  validateRequiredString(params as unknown as Record<string, unknown>, "bucket", "Bucket name");

  const response = await ctx.provider.s3.send(new ListObjectsV2Command({
    Bucket: params.bucket,
    Prefix: params.prefix,
    MaxKeys: params.max_keys ?? 100,
  }));

  const objects = response.Contents ?? [];
  const keyCount = response.KeyCount ?? objects.length;

  if (objects.length === 0) {
    throw noDataError("objects", `bucket=${params.bucket}${params.prefix ? `, prefix=${params.prefix}` : ""}`);
  }

  // Storage class distribution
  const storageCounts: Record<string, number> = {};
  let totalSize = 0;
  for (const obj of objects) {
    const sc = obj.StorageClass ?? "STANDARD";
    storageCounts[sc] = (storageCounts[sc] ?? 0) + 1;
    totalSize += obj.Size ?? 0;
  }

  const sections: string[] = [];
  sections.push(`## Objects in s3://${sanitizeForOutput(params.bucket)}${params.prefix ? `/${sanitizeForOutput(params.prefix)}` : ""}`);
  sections.push(`Objects shown: ${objects.length} (total in response: ${keyCount})`);
  sections.push(`Total size: ${formatBytes(totalSize)}`);
  sections.push(`Truncated: ${response.IsTruncated ? "yes" : "no"}`);
  sections.push("");

  sections.push("Storage Class Distribution:");
  for (const [sc, count] of Object.entries(storageCounts).sort((a, b) => b[1] - a[1])) {
    sections.push(`  ${sc}: ${count}`);
  }
  sections.push("");

  const headers = ["Key", "Size", "StorageClass", "LastModified"];
  const shown = objects.slice(0, 50);
  const rows = shown.map(o => ({
    Key: sanitizeForOutput(o.Key ?? "").slice(0, 80),
    Size: formatBytes(o.Size ?? 0),
    StorageClass: sanitizeForOutput(o.StorageClass ?? "STANDARD"),
    LastModified: o.LastModified ? o.LastModified.toISOString().slice(0, 10) : "N/A",
  }));

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, objects.length, shown.length, 0);

  const hints: string[] = [
    "Use prefix parameter to narrow results to a specific folder/path",
    "Use tl_bucket_cost_analyzer for storage cost breakdown by class",
    ...(response.IsTruncated ? ["Results were truncated. Use a more specific prefix to see more objects."] : []),
  ];

  return { content: trimmed, hints, pagination };
};
