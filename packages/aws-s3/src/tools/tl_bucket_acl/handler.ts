import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { S3Provider } from "../../adapter/client.js";
import type { BucketAclParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { validateRequiredString } from "../../formatter/errors.js";
import { GetBucketAclCommand } from "@aws-sdk/client-s3";

const PUBLIC_URIS = new Set([
  "http://acs.amazonaws.com/groups/global/AllUsers",
  "http://acs.amazonaws.com/groups/global/AuthenticatedUsers",
]);

export const bucketAclHandler = async (
  params: BucketAclParams,
  ctx: ToolContext<S3Provider>,
): Promise<ToolResult> => {
  validateRequiredString(params as unknown as Record<string, unknown>, "bucket", "Bucket name");

  const response = await ctx.provider.s3.send(new GetBucketAclCommand({ Bucket: params.bucket }));

  const owner = response.Owner?.DisplayName ?? response.Owner?.ID ?? "N/A";
  const grants = response.Grants ?? [];

  const publicGrants = grants.filter(g =>
    g.Grantee?.URI ? PUBLIC_URIS.has(g.Grantee.URI) : false,
  );

  const sections: string[] = [];
  sections.push(`## Bucket ACL`);
  sections.push(`Bucket: ${sanitizeForOutput(params.bucket)}`);
  sections.push(`Owner: ${sanitizeForOutput(owner)}`);
  sections.push(`Grants: ${grants.length}`);

  if (publicGrants.length > 0) {
    sections.push(`WARNING: ${publicGrants.length} grant(s) allow public access`);
  }
  sections.push("");

  if (grants.length > 0) {
    const headers = ["Grantee", "Type", "Permission"];
    const rows = grants.map(g => {
      let grantee = "N/A";
      const type = g.Grantee?.Type ?? "Unknown";
      if (g.Grantee?.URI) {
        grantee = g.Grantee.URI.replace("http://acs.amazonaws.com/groups/global/", "");
      } else if (g.Grantee?.DisplayName) {
        grantee = g.Grantee.DisplayName;
      } else if (g.Grantee?.ID) {
        grantee = g.Grantee.ID.slice(0, 16) + "...";
      }
      return {
        Grantee: sanitizeForOutput(grantee),
        Type: sanitizeForOutput(type),
        Permission: sanitizeForOutput(g.Permission ?? ""),
      };
    });
    sections.push(formatCSV(headers, rows));
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, grants.length, grants.length, 0);

  const hints: string[] = [
    "ACLs are a legacy access control mechanism. Prefer bucket policies for fine-grained access control.",
    "Use tl_public_access_block to block public ACL grants at the bucket/account level.",
    ...(publicGrants.length > 0 ? ["CRITICAL: Public ACL grants detected. Use tl_public_access_block to restrict."] : []),
  ];

  return { content: trimmed, hints, pagination };
};
