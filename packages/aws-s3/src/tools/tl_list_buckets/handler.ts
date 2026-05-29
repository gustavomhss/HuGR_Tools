import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { S3Provider } from "../../adapter/client.js";
import type { ListBucketsParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { ListBucketsCommand } from "@aws-sdk/client-s3";

export const listBucketsHandler = async (
  params: ListBucketsParams,
  ctx: ToolContext<S3Provider>,
): Promise<ToolResult> => {

  const response = await ctx.provider.s3.send(new ListBucketsCommand({}));
  let buckets = response.Buckets ?? [];

  if (params.prefix_filter) {
    const prefix = params.prefix_filter.toLowerCase();
    buckets = buckets.filter(b => (b.Name ?? "").toLowerCase().startsWith(prefix));
  }

  if (buckets.length === 0) {
    throw noDataError("buckets", params.prefix_filter ? `prefix=${params.prefix_filter}` : "this account");
  }

  const sections: string[] = [];
  sections.push(`## S3 Buckets (${buckets.length})`);
  sections.push("");

  const headers = ["Name", "CreationDate"];
  const rows = buckets.map(b => ({
    Name: sanitizeForOutput(b.Name ?? ""),
    CreationDate: b.CreationDate ? b.CreationDate.toISOString().slice(0, 10) : "N/A",
  }));

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, buckets.length, rows.length, 0);

  const hints: string[] = [
    "Use tl_list_objects to browse objects in a specific bucket",
    "Use tl_bucket_security_audit for a comprehensive security review of a bucket",
    "Use tl_public_exposure_scan to check all buckets for public access",
  ];

  return { content: trimmed, hints, pagination };
};
