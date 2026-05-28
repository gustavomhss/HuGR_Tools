import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsSecurityExtProvider } from "../../adapter/client.js";
import type { MacieBucketInventoryParams } from "./schema.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { DescribeBucketsCommand } from "@aws-sdk/client-macie2";

export const macieBucketInventoryHandler = async (rawParams: MacieBucketInventoryParams, ctx: ToolContext<AwsSecurityExtProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as MacieBucketInventoryParams;
  const limit = params.limit ?? 50;
  const sortBy = params.sort_by ?? "bucketName";

  const resp = await ctx.provider.macie.send(new DescribeBucketsCommand({
    maxResults: limit,
    sortCriteria: { attributeName: sortBy, orderBy: "ASC" },
  }));
  const buckets = resp.buckets ?? [];
  if (buckets.length === 0) throw noDataError("S3 buckets", "Macie");

  const headers = ["Bucket", "ClassifiableObjects", "SizeGB", "PublicAccess", "Encryption", "SharedAccess"];
  const rows = buckets.map(b => {
    const effectivePermission = b.publicAccess?.effectivePermission ?? "UNKNOWN";
    const isPublic = effectivePermission === "PUBLIC";
    const encType = b.serverSideEncryption?.type ?? "NONE";
    const shared = b.sharedAccess ?? "UNKNOWN";
    const sizeGB = ((b.classifiableSizeInBytes ?? 0) / (1024 * 1024 * 1024)).toFixed(2);
    return {
      Bucket: sanitizeForOutput(b.bucketName ?? ""),
      ClassifiableObjects: String(b.classifiableObjectCount ?? 0),
      SizeGB: sizeGB,
      PublicAccess: isPublic ? "PUBLIC" : "PRIVATE",
      Encryption: sanitizeForOutput(encType),
      SharedAccess: sanitizeForOutput(shared),
    };
  });

  const publicCount = rows.filter(r => r.PublicAccess === "PUBLIC").length;
  const unencryptedCount = rows.filter(r => r.Encryption === "NONE").length;

  let content = `## Macie S3 Bucket Inventory (${rows.length} buckets)\n\n`;
  content += `Public buckets: ${publicCount} | Unencrypted: ${unencryptedCount}\n\n`;
  content += formatCSV(headers, rows);

  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, rows.length, rows.length, 0);
  return {
    content: trimmed,
    hints: [
      "Use tl_macie_finding_summary for data sensitivity findings",
      "Use tl_macie_sensitive_data_scan for classification job status",
    ],
    pagination,
  };
};
