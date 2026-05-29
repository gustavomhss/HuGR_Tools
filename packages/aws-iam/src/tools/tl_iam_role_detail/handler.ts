import type { ToolContext } from "@hugr/kernel/tool";
import type { IAMProvider } from "../../adapter/client.js";
import type { IamRoleDetailParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { validateRequiredString } from "../../formatter/errors.js";
import {
  GetRoleCommand,
  ListRolePoliciesCommand,
  ListAttachedRolePoliciesCommand,
} from "@aws-sdk/client-iam";

export const iamRoleDetailHandler = async (
  rawParams: IamRoleDetailParams,
  ctx: ToolContext<IAMProvider>,
) => {
  const params = rawParams as unknown as IamRoleDetailParams;
  validateRequiredString(rawParams, "role_name", "role_name");
  const roleName = params.role_name;

  const [roleResp, inlineResp, attachedResp] = await Promise.all([
    ctx.provider.iam.send(new GetRoleCommand({ RoleName: roleName })),
    ctx.provider.iam.send(new ListRolePoliciesCommand({ RoleName: roleName })),
    ctx.provider.iam.send(new ListAttachedRolePoliciesCommand({ RoleName: roleName })),
  ]);

  const role = roleResp.Role;
  const sections: string[] = [];
  sections.push(`## IAM Role: ${sanitizeForOutput(roleName)}`);
  sections.push("");

  if (role) {
    sections.push(`ARN: ${sanitizeForOutput(role.Arn ?? "")}`);
    sections.push(`RoleId: ${sanitizeForOutput(role.RoleId ?? "")}`);
    sections.push(`Path: ${sanitizeForOutput(role.Path ?? "/")}`);
    sections.push(`Created: ${role.CreateDate?.toISOString().slice(0, 10) ?? "N/A"}`);
    sections.push(`MaxSessionDuration: ${((role.MaxSessionDuration ?? 3600) / 3600).toFixed(1)}h`);
    sections.push(`Description: ${sanitizeForOutput(role.Description ?? "N/A")}`);
    sections.push("");

    // Trust policy
    try {
      const trustDoc = JSON.parse(decodeURIComponent(role.AssumeRolePolicyDocument ?? "{}"));
      sections.push("## Trust Policy");
      const statements = trustDoc.Statement ?? [];
      for (const stmt of statements) {
        const effect = stmt.Effect ?? "Allow";
        const principal = stmt.Principal;
        const action = stmt.Action ?? "sts:AssumeRole";
        let principalStr = "unknown";
        if (typeof principal === "string") principalStr = principal;
        else if (principal?.Service) principalStr = `Service: ${Array.isArray(principal.Service) ? principal.Service.join(", ") : principal.Service}`;
        else if (principal?.AWS) principalStr = `AWS: ${Array.isArray(principal.AWS) ? principal.AWS.join(", ") : principal.AWS}`;
        else if (principal?.Federated) principalStr = `Federated: ${Array.isArray(principal.Federated) ? principal.Federated.join(", ") : principal.Federated}`;
        sections.push(`  ${effect}: ${sanitizeForOutput(principalStr)} -> ${sanitizeForOutput(String(action))}`);

        if (stmt.Condition) {
          sections.push(`    Condition: ${sanitizeForOutput(JSON.stringify(stmt.Condition).slice(0, 150))}`);
        }
      }
      sections.push("");
    } catch {
      sections.push("Trust policy: could not parse");
      sections.push("");
    }
  }

  // Policies
  const inlinePolicies = inlineResp.PolicyNames ?? [];
  const attachedPolicies = attachedResp.AttachedPolicies ?? [];
  sections.push(`## Policies (${inlinePolicies.length} inline, ${attachedPolicies.length} attached)`);
  if (inlinePolicies.length > 0 || attachedPolicies.length > 0) {
    const headers = ["PolicyName", "Type", "ARN"];
    const rows = [
      ...inlinePolicies.map(p => ({ PolicyName: sanitizeForOutput(p), Type: "inline", ARN: "N/A" })),
      ...attachedPolicies.map(p => ({ PolicyName: sanitizeForOutput(p.PolicyName ?? ""), Type: "attached", ARN: sanitizeForOutput(p.PolicyArn ?? "") })),
    ];
    sections.push(formatCSV(headers, rows));
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

  const hints: string[] = [
    "Use tl_role_permission_blast_radius for a full blast radius analysis",
    "Use tl_policy_overprivilege_scan to check for overprivileged policies",
    "Use tl_service_role_inventory for all service roles",
  ];

  return { content: trimmed, hints, pagination };
};
