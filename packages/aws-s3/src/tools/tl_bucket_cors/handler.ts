import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { S3Provider } from "../../adapter/client.js";
import type { BucketCorsParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { validateRequiredString } from "../../formatter/errors.js";
import { GetBucketCorsCommand } from "@aws-sdk/client-s3";

export const bucketCorsHandler = async (
  params: BucketCorsParams,
  ctx: ToolContext<S3Provider>,
): Promise<ToolResult> => {
  validateRequiredString(params as unknown as Record<string, unknown>, "bucket", "Bucket name");

  let rules;
  try {
    const response = await ctx.provider.s3.send(new GetBucketCorsCommand({ Bucket: params.bucket }));
    rules = response.CORSRules ?? [];
  } catch (err: unknown) {
    const error = err as Error;
    if (error.name === "NoSuchCORSConfiguration" || error.message?.includes("NoSuchCORSConfiguration")) {
      return {
        content: `## Bucket CORS\nBucket: ${sanitizeForOutput(params.bucket)}\n\nNo CORS configuration. Cross-origin requests will be blocked by browsers.`,
        hints: ["CORS is only needed if the bucket serves content directly to browsers."],
      };
    }
    throw err;
  }

  const wildcardRules = rules.filter(r => (r.AllowedOrigins ?? []).includes("*"));

  const sections: string[] = [];
  sections.push(`## Bucket CORS`);
  sections.push(`Bucket: ${sanitizeForOutput(params.bucket)}`);
  sections.push(`Rules: ${rules.length}`);
  if (wildcardRules.length > 0) {
    sections.push(`WARNING: ${wildcardRules.length} rule(s) allow all origins (*)`);
  }
  sections.push("");

  const headers = ["Origins", "Methods", "AllowedHeaders", "MaxAge"];
  const rows = rules.map(r => ({
    Origins: sanitizeForOutput((r.AllowedOrigins ?? []).join(", ")).slice(0, 60),
    Methods: sanitizeForOutput((r.AllowedMethods ?? []).join(", ")),
    AllowedHeaders: sanitizeForOutput((r.AllowedHeaders ?? []).join(", ")).slice(0, 40),
    MaxAge: `${r.MaxAgeSeconds ?? 0}s`,
  }));

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, rules.length, rules.length, 0);

  const hints: string[] = [
    "Restrict AllowedOrigins to specific domains instead of wildcard (*)",
    ...(wildcardRules.length > 0 ? ["WARNING: Wildcard origins allow any website to make cross-origin requests."] : []),
  ];

  return { content: trimmed, hints, pagination };
};
