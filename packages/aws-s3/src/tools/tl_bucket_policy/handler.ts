import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { S3Provider } from "../../adapter/client.js";
import type { BucketPolicyParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { validateRequiredString } from "../../formatter/errors.js";
import { GetBucketPolicyCommand } from "@aws-sdk/client-s3";

function flattenPrincipal(principal: unknown): string {
  if (principal === "*") return "*";
  if (typeof principal === "string") return principal;
  if (typeof principal === "object" && principal !== null) {
    const entries = Object.entries(principal as Record<string, unknown>);
    return entries.map(([k, v]) => `${k}:${Array.isArray(v) ? v.join(",") : v}`).join("; ");
  }
  return String(principal);
}

function flattenAction(action: unknown): string {
  if (typeof action === "string") return action;
  if (Array.isArray(action)) return action.join(", ");
  return String(action);
}

function flattenResource(resource: unknown): string {
  if (typeof resource === "string") return resource;
  if (Array.isArray(resource)) return resource.join(", ");
  return String(resource);
}

export const bucketPolicyHandler = async (
  params: BucketPolicyParams,
  ctx: ToolContext<S3Provider>,
): Promise<ToolResult> => {
  validateRequiredString(params as unknown as Record<string, unknown>, "bucket", "Bucket name");

  let policyJson: string;
  try {
    const response = await ctx.provider.s3.send(new GetBucketPolicyCommand({ Bucket: params.bucket }));
    policyJson = response.Policy ?? "{}";
  } catch (err: unknown) {
    const error = err as Error;
    if (error.name === "NoSuchBucketPolicy" || error.message?.includes("NoSuchBucketPolicy")) {
      return {
        content: `## Bucket Policy\nBucket: ${sanitizeForOutput(params.bucket)}\n\nNo bucket policy attached.`,
        hints: [
          "This bucket has no resource-based policy. Access is controlled only by IAM policies and ACLs.",
          "Use tl_bucket_acl to check the Access Control List.",
          "Use tl_public_access_block to verify public access settings.",
        ],
      };
    }
    throw err;
  }

  const policy = JSON.parse(policyJson) as {
    Version?: string;
    Statement?: Array<Record<string, unknown>>;
  };

  const statements = policy.Statement ?? [];

  const sections: string[] = [];
  sections.push(`## Bucket Policy`);
  sections.push(`Bucket: ${sanitizeForOutput(params.bucket)}`);
  sections.push(`Policy version: ${sanitizeForOutput(policy.Version ?? "N/A")}`);
  sections.push(`Statements: ${statements.length}`);
  sections.push("");

  // Flag public access
  const publicStatements = statements.filter(
    s => s.Effect === "Allow" && flattenPrincipal(s.Principal) === "*",
  );

  if (publicStatements.length > 0) {
    sections.push(`WARNING: ${publicStatements.length} statement(s) grant public access (Principal: *)`);
    sections.push("");
  }

  if (statements.length > 0) {
    const headers = ["Effect", "Principal", "Action", "Resource"];
    const rows = statements.map(s => ({
      Effect: sanitizeForOutput(String(s.Effect ?? "")),
      Principal: sanitizeForOutput(flattenPrincipal(s.Principal)).slice(0, 60),
      Action: sanitizeForOutput(flattenAction(s.Action)).slice(0, 60),
      Resource: sanitizeForOutput(flattenResource(s.Resource)).slice(0, 60),
    }));
    sections.push(formatCSV(headers, rows));
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, statements.length, statements.length, 0);

  const hints: string[] = [
    "Use tl_bucket_acl to also check legacy ACL-based permissions",
    "Use tl_public_access_block to verify S3 Block Public Access settings",
    ...(publicStatements.length > 0 ? ["CRITICAL: Bucket policy allows public access. Review Principal: * statements."] : []),
  ];

  return { content: trimmed, hints, pagination };
};
