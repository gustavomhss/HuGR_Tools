import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsSecurityProvider } from "../../adapter/client.js";
import type { WafRuleEffectivenessParams } from "./schema.js";
import { validateRequiredString, noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { GetWebACLCommand } from "@aws-sdk/client-wafv2";

export const wafRuleEffectivenessHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<AwsSecurityProvider>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "acl_name");
  validateRequiredString(p, "acl_id");
  const params = rawParams as WafRuleEffectivenessParams;

  const resp = await ctx.provider.waf.send(new GetWebACLCommand({ Name: params.acl_name, Id: params.acl_id, Scope: params.scope ?? "REGIONAL" })).catch((err: Error) => {
    if (err.name === "WAFNonexistentItemException" || err.name === "ResourceNotFoundException") throw noDataError(params.acl_name, "WAF Web ACLs");
    throw err;
  });

  const acl = resp.WebACL;
  const rules = acl?.Rules ?? [];

  const sections: string[] = [];
  sections.push(`## WAF Rule Effectiveness: ${sanitizeForOutput(acl?.Name ?? params.acl_name)}`);
  sections.push(`Default Action: ${sanitizeForOutput(JSON.stringify(acl?.DefaultAction ?? {}))}`);
  sections.push(`Rules: ${rules.length}`);

  if (rules.length > 0) {
    const headers = ["Priority", "Name", "Action", "OverrideAction"];
    const rows = rules.map(r => ({
      Priority: String(r.Priority ?? 0),
      Name: sanitizeForOutput(r.Name ?? ""),
      Action: r.Action ? sanitizeForOutput(Object.keys(r.Action)[0] ?? "") : "N/A",
      OverrideAction: r.OverrideAction ? sanitizeForOutput(Object.keys(r.OverrideAction)[0] ?? "") : "N/A",
    }));
    sections.push("");
    sections.push(formatCSV(headers, rows));
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, rules.length, rules.length, 0);
  return { content: trimmed, hints: ["Use tl_waf_acl_inventory for all ACLs", "Use tl_waf_ip_set_inspector for IP set details"], pagination };
};
