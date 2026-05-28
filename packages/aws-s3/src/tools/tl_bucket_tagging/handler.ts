import type { ToolHandler } from "../../server.js";
import type { BucketTaggingParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { validateRequiredString } from "../../formatter/errors.js";
import { GetBucketTaggingCommand } from "@aws-sdk/client-s3";

export const bucketTaggingHandler: ToolHandler = async (rawParams, ctx) => {
  const params = rawParams as unknown as BucketTaggingParams;
  validateRequiredString(rawParams, "bucket", "Bucket name");

  let tagSet;
  try {
    const response = await ctx.aws.send(new GetBucketTaggingCommand({ Bucket: params.bucket }));
    tagSet = response.TagSet ?? [];
  } catch (err: unknown) {
    const error = err as Error;
    if (error.name === "NoSuchTagSet" || error.message?.includes("NoSuchTagSet")) {
      return {
        content: `## Bucket Tagging\nBucket: ${sanitizeForOutput(params.bucket)}\n\nNo tags configured.`,
        hints: [
          "Tags are essential for cost allocation, compliance, and access control",
          "Consider adding Environment, Team, Project, and CostCenter tags",
        ],
      };
    }
    throw err;
  }

  const sections: string[] = [];
  sections.push(`## Bucket Tagging`);
  sections.push(`Bucket: ${sanitizeForOutput(params.bucket)}`);
  sections.push(`Tags: ${tagSet.length}`);
  sections.push("");

  if (tagSet.length > 0) {
    const headers = ["Key", "Value"];
    const rows = tagSet.map(t => ({
      Key: sanitizeForOutput(t.Key ?? ""),
      Value: sanitizeForOutput(t.Value ?? ""),
    }));
    sections.push(formatCSV(headers, rows));
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, tagSet.length, tagSet.length, 0);

  const hints: string[] = [
    "Tags are used for cost allocation reports and IAM tag-based access control",
    "AWS recommends: Environment, Team, Project, CostCenter tags at minimum",
  ];

  return { content: trimmed, hints, pagination };
};
