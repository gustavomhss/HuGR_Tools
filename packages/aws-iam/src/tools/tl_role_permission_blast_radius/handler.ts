import type { ToolContext } from "@hugr/kernel/tool";
import type { IAMProvider } from "../../adapter/client.js";
import type { RolePermissionBlastRadiusParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { validateRequiredString } from "../../formatter/errors.js";
import {
  GetRoleCommand,
  ListRolePoliciesCommand,
  ListAttachedRolePoliciesCommand,
  GetPolicyCommand,
  GetPolicyVersionCommand,
  GetRolePolicyCommand,
} from "@aws-sdk/client-iam";

interface Finding {
  severity: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
  finding: string;
}

function analyzeStatements(statements: Array<Record<string, unknown>>): Finding[] {
  const findings: Finding[] = [];
  for (const stmt of statements) {
    if (stmt.Effect !== "Allow") continue;
    const actions = Array.isArray(stmt.Action) ? stmt.Action : [stmt.Action];
    const resources = Array.isArray(stmt.Resource) ? stmt.Resource : [stmt.Resource];

    for (const action of actions) {
      if (action === "*") {
        findings.push({ severity: "CRITICAL", finding: `Full admin: Action=* Resource=${String(resources[0] ?? "*")}` });
      } else if (typeof action === "string" && action.endsWith(":*")) {
        const service = action.replace(":*", "");
        findings.push({ severity: "HIGH", finding: `Full service access: ${sanitizeForOutput(service)}:*` });
      }
    }

    for (const resource of resources) {
      if (resource === "*" && !actions.includes("*")) {
        findings.push({ severity: "MEDIUM", finding: `Wildcard resource for actions: ${sanitizeForOutput(String(actions.slice(0, 3)))}` });
      }
    }

    if (!stmt.Condition) {
      const hasWriteActions = actions.some((a: unknown) => {
        const s = String(a);
        return s.includes("Put") || s.includes("Create") || s.includes("Delete") || s.includes("Update") || s.includes("Attach") || s.includes("Detach");
      });
      if (hasWriteActions && resources.includes("*")) {
        findings.push({ severity: "HIGH", finding: `Write actions on * without conditions` });
      }
    }
  }
  return findings;
}

export const rolePermissionBlastRadiusHandler = async (
  rawParams: RolePermissionBlastRadiusParams,
  ctx: ToolContext<IAMProvider>,
) => {
  const params = rawParams as unknown as RolePermissionBlastRadiusParams;
  validateRequiredString(rawParams, "role_name", "role_name");
  const roleName = params.role_name;

  // Fetch role + policies
  const [roleResp, inlineResp, attachedResp] = await Promise.all([
    ctx.provider.iam.send(new GetRoleCommand({ RoleName: roleName })),
    ctx.provider.iam.send(new ListRolePoliciesCommand({ RoleName: roleName })),
    ctx.provider.iam.send(new ListAttachedRolePoliciesCommand({ RoleName: roleName })),
  ]);

  const role = roleResp.Role;
  const inlinePolicies = inlineResp.PolicyNames ?? [];
  const attachedPolicies = attachedResp.AttachedPolicies ?? [];
  const allFindings: Finding[] = [];

  // Analyze inline policies
  for (const policyName of inlinePolicies.slice(0, 10)) {
    try {
      const policyResp = await ctx.provider.iam.send(new GetRolePolicyCommand({ RoleName: roleName, PolicyName: policyName }));
      const doc = JSON.parse(decodeURIComponent(policyResp.PolicyDocument ?? "{}"));
      const stmts = doc.Statement ?? [];
      const findings = analyzeStatements(stmts);
      for (const f of findings) {
        allFindings.push({ ...f, finding: `[inline:${sanitizeForOutput(policyName)}] ${f.finding}` });
      }
    } catch {
      // Skip unparseable policies
    }
  }

  // Analyze attached policies
  for (const policy of attachedPolicies.slice(0, 10)) {
    try {
      const policyDetail = await ctx.provider.iam.send(new GetPolicyCommand({ PolicyArn: policy.PolicyArn! }));
      const versionId = policyDetail.Policy?.DefaultVersionId ?? "v1";
      const versionResp = await ctx.provider.iam.send(new GetPolicyVersionCommand({
        PolicyArn: policy.PolicyArn!,
        VersionId: versionId,
      }));
      const doc = JSON.parse(decodeURIComponent(versionResp.PolicyVersion?.Document ?? "{}"));
      const stmts = doc.Statement ?? [];
      const findings = analyzeStatements(stmts);
      for (const f of findings) {
        allFindings.push({ ...f, finding: `[attached:${sanitizeForOutput(policy.PolicyName ?? "")}] ${f.finding}` });
      }
    } catch {
      // Skip unparseable policies
    }
  }

  // Trust policy analysis
  let trustPrincipals: string[] = [];
  if (role?.AssumeRolePolicyDocument) {
    try {
      const trustDoc = JSON.parse(decodeURIComponent(role.AssumeRolePolicyDocument));
      for (const stmt of trustDoc.Statement ?? []) {
        const p = stmt.Principal;
        if (typeof p === "string") trustPrincipals.push(p);
        else if (p?.AWS) trustPrincipals.push(...(Array.isArray(p.AWS) ? p.AWS : [p.AWS]));
        else if (p?.Service) trustPrincipals.push(...(Array.isArray(p.Service) ? p.Service : [p.Service]));
        else if (p?.Federated) trustPrincipals.push(...(Array.isArray(p.Federated) ? p.Federated : [p.Federated]));
        if (p === "*" || p?.AWS === "*") {
          allFindings.push({ severity: "CRITICAL", finding: "Trust policy allows ANY principal to assume this role" });
        }
      }
    } catch {
      // Skip
    }
  }

  allFindings.sort((a, b) => {
    const order: Record<string, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
    return (order[a.severity] ?? 4) - (order[b.severity] ?? 4);
  });

  const sections: string[] = [];
  sections.push(`## Blast Radius: ${sanitizeForOutput(roleName)}`);
  sections.push(`Policies analyzed: ${inlinePolicies.length} inline + ${attachedPolicies.length} attached`);
  sections.push(`Findings: ${allFindings.length}`);
  sections.push("");

  if (trustPrincipals.length > 0) {
    sections.push("## Who Can Assume This Role");
    for (const p of trustPrincipals.slice(0, 10)) {
      sections.push(`  - ${sanitizeForOutput(p)}`);
    }
    sections.push("");
  }

  if (allFindings.length > 0) {
    sections.push("## Permission Findings");
    const headers = ["Severity", "Finding"];
    const rows = allFindings.map(f => ({
      Severity: f.severity,
      Finding: f.finding.slice(0, 120),
    }));
    sections.push(formatCSV(headers, rows));
  } else {
    sections.push("No overprivilege findings detected.");
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, allFindings.length, allFindings.length, 0);

  const critical = allFindings.filter(f => f.severity === "CRITICAL").length;
  const hints: string[] = [
    "Use tl_policy_overprivilege_scan for account-wide policy analysis",
    "Use tl_iam_role_detail for full role metadata",
    ...(critical > 0 ? [`CRITICAL: ${critical} finding(s) — this role may have admin-equivalent access`] : []),
    ...(trustPrincipals.includes("*") ? ["CRITICAL: Any AWS principal can assume this role"] : []),
  ];

  return { content: trimmed, hints, pagination };
};
