import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsAuditProvider } from "../../adapter/client.js";
import type { DiscoveredResourcesParams } from "./schema.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { GetDiscoveredResourceCountsCommand } from "@aws-sdk/client-config-service";

export const discoveredResourcesHandler = async (rawParams: DiscoveredResourcesParams, ctx: ToolContext<AwsAuditProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as DiscoveredResourcesParams;

  const resp = await ctx.provider.config.send(new GetDiscoveredResourceCountsCommand({ resourceTypes: params.resource_type ? [params.resource_type] : undefined, limit: params.limit ?? 50 }));
  const counts = resp.resourceCounts ?? [];
  if (counts.length === 0) throw noDataError("discovered resources", "AWS Config");

  const total = resp.totalDiscoveredResources ?? 0;
  const headers = ["ResourceType", "Count"];
  const rows = counts.map(c => ({ ResourceType: sanitizeForOutput(c.resourceType ?? ""), Count: String(c.count ?? 0) }));

  const content = `## Discovered Resources (${total} total, ${rows.length} types)\n\n${formatCSV(headers, rows)}`;
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, rows.length, rows.length, 0);
  return { content: trimmed, hints: ["Use tl_resource_compliance_lookup for compliance of specific resources", "Use tl_compliance_dashboard for overall compliance status"], pagination };
};
