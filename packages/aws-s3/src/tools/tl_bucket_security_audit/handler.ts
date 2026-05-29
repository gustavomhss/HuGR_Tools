import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { S3Provider } from "../../adapter/client.js";
import type { BucketSecurityAuditParams } from "./schema.js";
import type { SecurityFinding } from "./types.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { validateRequiredString } from "../../formatter/errors.js";
import {
  GetBucketPolicyCommand,
  GetBucketAclCommand,
  GetPublicAccessBlockCommand,
  GetBucketEncryptionCommand,
} from "@aws-sdk/client-s3";

const PUBLIC_URIS = new Set([
  "http://acs.amazonaws.com/groups/global/AllUsers",
  "http://acs.amazonaws.com/groups/global/AuthenticatedUsers",
]);

export const bucketSecurityAuditHandler = async (
  params: BucketSecurityAuditParams,
  ctx: ToolContext<S3Provider>,
): Promise<ToolResult> => {
  validateRequiredString(params as unknown as Record<string, unknown>, "bucket", "Bucket name");
  const bucket = params.bucket;

  const [policyRes, aclRes, pabRes, encRes] = await Promise.allSettled([
    ctx.provider.s3.send(new GetBucketPolicyCommand({ Bucket: bucket })),
    ctx.provider.s3.send(new GetBucketAclCommand({ Bucket: bucket })),
    ctx.provider.s3.send(new GetPublicAccessBlockCommand({ Bucket: bucket })),
    ctx.provider.s3.send(new GetBucketEncryptionCommand({ Bucket: bucket })),
  ]);

  const findings: SecurityFinding[] = [];

  // === Public Access Block ===
  if (pabRes.status === "fulfilled") {
    const cfg = pabRes.value.PublicAccessBlockConfiguration;
    const allBlocked = cfg?.BlockPublicAcls && cfg?.IgnorePublicAcls && cfg?.BlockPublicPolicy && cfg?.RestrictPublicBuckets;
    if (!allBlocked) {
      const disabled = [
        !cfg?.BlockPublicAcls && "BlockPublicAcls",
        !cfg?.IgnorePublicAcls && "IgnorePublicAcls",
        !cfg?.BlockPublicPolicy && "BlockPublicPolicy",
        !cfg?.RestrictPublicBuckets && "RestrictPublicBuckets",
      ].filter(Boolean);
      findings.push({ severity: "HIGH", category: "Public Access Block", finding: `Disabled: ${disabled.join(", ")}` });
    } else {
      findings.push({ severity: "INFO", category: "Public Access Block", finding: "All 4 settings enabled" });
    }
  } else {
    findings.push({ severity: "CRITICAL", category: "Public Access Block", finding: "No public access block configured" });
  }

  // === Bucket Policy ===
  if (policyRes.status === "fulfilled" && policyRes.value.Policy) {
    try {
      const policy = JSON.parse(policyRes.value.Policy) as { Statement?: Array<Record<string, unknown>> };
      const publicStmts = (policy.Statement ?? []).filter(s => {
        const principal = s.Principal;
        return principal === "*" || (typeof principal === "object" && principal !== null && (principal as Record<string, unknown>)["AWS"] === "*");
      });
      if (publicStmts.length > 0) {
        findings.push({ severity: "CRITICAL", category: "Bucket Policy", finding: `${publicStmts.length} statement(s) grant public access (Principal: *)` });
      } else {
        findings.push({ severity: "INFO", category: "Bucket Policy", finding: `${(policy.Statement ?? []).length} statement(s), none public` });
      }
    } catch {
      findings.push({ severity: "MEDIUM", category: "Bucket Policy", finding: "Policy exists but could not be parsed" });
    }
  } else if (policyRes.status === "rejected") {
    findings.push({ severity: "INFO", category: "Bucket Policy", finding: "No bucket policy (access via IAM only)" });
  }

  // === ACL ===
  if (aclRes.status === "fulfilled") {
    const grants = aclRes.value.Grants ?? [];
    const publicGrants = grants.filter(g => g.Grantee?.URI ? PUBLIC_URIS.has(g.Grantee.URI) : false);
    if (publicGrants.length > 0) {
      findings.push({ severity: "CRITICAL", category: "ACL", finding: `${publicGrants.length} public ACL grant(s)` });
    } else {
      findings.push({ severity: "INFO", category: "ACL", finding: `${grants.length} grant(s), none public` });
    }
  }

  // === Encryption ===
  if (encRes.status === "fulfilled") {
    const rules = encRes.value.ServerSideEncryptionConfiguration?.Rules ?? [];
    if (rules.length > 0) {
      const algo = rules[0]?.ApplyServerSideEncryptionByDefault?.SSEAlgorithm ?? "unknown";
      const bucketKey = rules[0]?.BucketKeyEnabled ? "yes" : "no";
      findings.push({ severity: "INFO", category: "Encryption", finding: `${algo}, BucketKey=${bucketKey}` });
    } else {
      findings.push({ severity: "MEDIUM", category: "Encryption", finding: "Encryption config present but no rules" });
    }
  } else {
    findings.push({ severity: "HIGH", category: "Encryption", finding: "No default encryption configured" });
  }

  // Sort by severity
  const sevOrder: Record<string, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3, INFO: 4 };
  findings.sort((a, b) => (sevOrder[a.severity] ?? 5) - (sevOrder[b.severity] ?? 5));

  const criticalCount = findings.filter(f => f.severity === "CRITICAL").length;
  const highCount = findings.filter(f => f.severity === "HIGH").length;

  const sections: string[] = [];
  sections.push(`## S3 Bucket Security Audit`);
  sections.push(`Bucket: ${sanitizeForOutput(bucket)}`);
  sections.push(`Findings: ${findings.length} (CRITICAL: ${criticalCount}, HIGH: ${highCount})`);
  sections.push("");

  const headers = ["Severity", "Category", "Finding"];
  const rows = findings.map(f => ({
    Severity: f.severity,
    Category: f.category,
    Finding: f.finding.slice(0, 100),
  }));
  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, findings.length, findings.length, 0);

  const hints: string[] = [
    ...(criticalCount > 0 ? [`CRITICAL: ${criticalCount} critical finding(s) require immediate attention`] : []),
    "Use tl_bucket_policy for detailed policy statement analysis",
    "Use tl_public_access_block to verify and configure public access block settings",
    "Use tl_bucket_encryption to review encryption configuration in detail",
  ];

  return { content: trimmed, hints, pagination };
};
