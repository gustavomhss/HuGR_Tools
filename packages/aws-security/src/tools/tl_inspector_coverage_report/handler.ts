import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsSecurityProvider } from "../../adapter/client.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { ListCoverageCommand } from "@aws-sdk/client-inspector2";

export const inspectorCoverageReportHandler = async (_rawParams: Record<string, unknown>, ctx: ToolContext<AwsSecurityProvider>): Promise<ToolResult> => {
  const resp = await ctx.provider.inspector.send(new ListCoverageCommand({ maxResults: 50 }));
  const items = resp.coveredResources ?? [];
  if (items.length === 0) throw noDataError("coverage", "Inspector");

  const headers = ["ResourceId", "ResourceType", "ScanType", "ScanStatus"];
  const rows = items.map(i => ({
    ResourceId: sanitizeForOutput(i.resourceId ?? ""),
    ResourceType: sanitizeForOutput(i.resourceType ?? ""),
    ScanType: sanitizeForOutput(i.scanType ?? ""),
    ScanStatus: sanitizeForOutput(i.scanStatus?.statusCode ?? ""),
  }));

  const content = `## Inspector Coverage (${rows.length} resources)\n\n${formatCSV(headers, rows)}`;
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, rows.length, rows.length, 0);
  return { content: trimmed, hints: ["Use tl_inspector_finding_details for specific findings", "Use tl_vulnerability_triage for prioritized vulnerabilities"], pagination };
};
