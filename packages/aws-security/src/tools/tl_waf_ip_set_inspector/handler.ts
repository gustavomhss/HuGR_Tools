import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsSecurityProvider } from "../../adapter/client.js";
import type { WafIpSetInspectorParams } from "./schema.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { ListIPSetsCommand } from "@aws-sdk/client-wafv2";

export const wafIpSetInspectorHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<AwsSecurityProvider>): Promise<ToolResult> => {
  const params = rawParams as WafIpSetInspectorParams;
  const resp = await ctx.provider.waf.send(new ListIPSetsCommand({ Scope: params.scope ?? "REGIONAL", Limit: 100 }));
  const ipSets = resp.IPSets ?? [];
  if (ipSets.length === 0) throw noDataError("IP sets", "WAFv2");

  const headers = ["Name", "ID", "Description"];
  const rows = ipSets.map(s => ({ Name: sanitizeForOutput(s.Name ?? ""), ID: sanitizeForOutput(s.Id ?? ""), Description: sanitizeForOutput(s.Description ?? "") }));

  const content = `## WAF IP Sets (${rows.length})\n\n${formatCSV(headers, rows)}`;
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, rows.length, rows.length, 0);
  return { content: trimmed, hints: ["Use tl_waf_acl_inventory for ACL overview", "Use tl_waf_rule_effectiveness for rule analysis"], pagination };
};
