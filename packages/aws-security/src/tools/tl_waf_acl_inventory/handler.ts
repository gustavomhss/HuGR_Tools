import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsSecurityProvider } from "../../adapter/client.js";
import type { WafAclInventoryParams } from "./schema.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { ListWebACLsCommand } from "@aws-sdk/client-wafv2";

export const wafAclInventoryHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<AwsSecurityProvider>): Promise<ToolResult> => {
  const params = rawParams as WafAclInventoryParams;
  const resp = await ctx.provider.waf.send(new ListWebACLsCommand({ Scope: params.scope ?? "REGIONAL", Limit: 100 }));
  const acls = resp.WebACLs ?? [];
  if (acls.length === 0) throw noDataError("Web ACLs", "WAFv2");

  const headers = ["Name", "ID", "Description"];
  const rows = acls.map(a => ({ Name: sanitizeForOutput(a.Name ?? ""), ID: sanitizeForOutput(a.Id ?? ""), Description: sanitizeForOutput(a.Description ?? "") }));

  const content = `## WAF Web ACLs (${rows.length})\n\n${formatCSV(headers, rows)}`;
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, rows.length, rows.length, 0);
  return { content: trimmed, hints: ["Use tl_waf_rule_effectiveness for rule analysis", "Use tl_waf_ip_set_inspector for IP set details"], pagination };
};
