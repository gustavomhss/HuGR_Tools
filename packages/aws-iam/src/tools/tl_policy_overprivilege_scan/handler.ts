import type { ToolContext } from "@hugr/kernel/tool";
import type { IAMProvider } from "../../adapter/client.js";
import type { PolicyOverprivilegeScanParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import {
  ListPoliciesCommand,
  GetPolicyVersionCommand,
} from "@aws-sdk/client-iam";

interface Finding {
  policyName: string;
  severity: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
  finding: string;
}

const DANGEROUS_ACTIONS = new Set([
  "iam:*", "iam:CreateUser", "iam:CreateRole", "iam:AttachUserPolicy",
  "iam:AttachRolePolicy", "iam:PutUserPolicy", "iam:PutRolePolicy",
  "iam:CreatePolicyVersion", "iam:SetDefaultPolicyVersion",
  "sts:AssumeRole", "iam:PassRole",
  "organizations:*", "account:*",
]);

export const policyOverprivilegeScanHandler = async (
  rawParams: PolicyOverprivilegeScanParams,
  ctx: ToolContext<IAMProvider>,
) => {
  const params = rawParams as unknown as PolicyOverprivilegeScanParams;
  const maxItems = params.limit ?? 50;

  const policiesResp = await ctx.provider.iam.send(new ListPoliciesCommand({
    MaxItems: maxItems,
    Scope: params.scope ?? "Local",
    OnlyAttached: true,
  }));

  const policies = policiesResp.Policies ?? [];

  if (policies.length === 0) {
    throw noDataError("attached IAM policies", `scope=${params.scope ?? "Local"}`);
  }

  const allFindings: Finding[] = [];

  // Analyze up to 20 policies
  const toCheck = policies.slice(0, 20);
  const results = await Promise.allSettled(
    toCheck.map(async (policy) => {
      const versionId = policy.DefaultVersionId ?? "v1";
      const versionResp = await ctx.provider.iam.send(new GetPolicyVersionCommand({
        PolicyArn: policy.Arn!,
        VersionId: versionId,
      }));

      const doc = JSON.parse(decodeURIComponent(versionResp.PolicyVersion?.Document ?? "{}"));
      const statements = doc.Statement ?? [];
      const policyName = policy.PolicyName ?? "unknown";
      const findings: Finding[] = [];

      for (const stmt of statements) {
        if (stmt.Effect !== "Allow") continue;
        const actions: string[] = Array.isArray(stmt.Action) ? stmt.Action : [stmt.Action].filter(Boolean);
        const resources: string[] = Array.isArray(stmt.Resource) ? stmt.Resource : [stmt.Resource].filter(Boolean);

        // Full admin check
        if (actions.includes("*") && resources.includes("*")) {
          findings.push({ policyName, severity: "CRITICAL", finding: "Full admin: Action=* Resource=*" });
          continue;
        }

        // Wildcard actions on specific services
        for (const action of actions) {
          if (typeof action === "string" && action.endsWith(":*")) {
            findings.push({ policyName, severity: "HIGH", finding: `Full service access: ${sanitizeForOutput(action)}` });
          }
          if (DANGEROUS_ACTIONS.has(action)) {
            findings.push({ policyName, severity: "HIGH", finding: `Privilege escalation risk: ${sanitizeForOutput(action)}` });
          }
        }

        // NotAction (overly broad deny-except pattern)
        if (stmt.NotAction) {
          findings.push({ policyName, severity: "MEDIUM", finding: "Uses NotAction — allows ALL actions except listed" });
        }

        // No condition on sensitive actions
        if (!stmt.Condition && actions.some((a: string) => DANGEROUS_ACTIONS.has(a))) {
          findings.push({ policyName, severity: "MEDIUM", finding: "Dangerous actions without conditions" });
        }
      }

      return findings;
    }),
  );

  for (const result of results) {
    if (result.status === "fulfilled") {
      allFindings.push(...result.value);
    }
  }

  allFindings.sort((a, b) => {
    const order: Record<string, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
    return (order[a.severity] ?? 4) - (order[b.severity] ?? 4);
  });

  const critical = allFindings.filter(f => f.severity === "CRITICAL").length;
  const high = allFindings.filter(f => f.severity === "HIGH").length;

  const sections: string[] = [];
  sections.push("## Policy Overprivilege Scan");
  sections.push(`Policies scanned: ${toCheck.length}/${policies.length} (attached, scope: ${params.scope ?? "Local"})`);
  sections.push(`Findings: ${allFindings.length} (${critical} CRITICAL, ${high} HIGH)`);
  sections.push("");

  if (allFindings.length > 0) {
    const headers = ["Severity", "Policy", "Finding"];
    const rows = allFindings.map(f => ({
      Severity: f.severity,
      Policy: sanitizeForOutput(f.policyName),
      Finding: f.finding.slice(0, 100),
    }));
    sections.push(formatCSV(headers, rows));
  } else {
    sections.push("No overprivilege findings detected.");
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, allFindings.length, allFindings.length, 0);

  const hints: string[] = [
    "Use tl_role_permission_blast_radius for deep analysis of a specific role",
    "Use tl_iam_policy_list to see all policies including unattached ones",
    ...(critical > 0 ? [`CRITICAL: ${critical} policies with full admin access (Action=* Resource=*)`] : []),
  ];

  return { content: trimmed, hints, pagination };
};
