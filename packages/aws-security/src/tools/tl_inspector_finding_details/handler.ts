import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsSecurityProvider } from "../../adapter/client.js";
import type { InspectorFindingDetailsParams } from "./schema.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { ListFindingsCommand } from "@aws-sdk/client-inspector2";

export const inspectorFindingDetailsHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<AwsSecurityProvider>): Promise<ToolResult> => {
  const params = rawParams as InspectorFindingDetailsParams;
  const severity = params.severity ?? "HIGH";

  const resp = await ctx.provider.inspector.send(new ListFindingsCommand({
    filterCriteria: { severity: [{ comparison: "EQUALS", value: severity }] },
    maxResults: params.limit ?? 25,
    sortCriteria: { field: "SEVERITY", sortOrder: "DESC" },
  }));

  const findings = resp.findings ?? [];
  if (findings.length === 0) throw noDataError(`${severity} findings`, "Inspector");

  const headers = ["Severity", "Title", "Type", "Resource", "Status"];
  const rows = findings.map(f => ({
    Severity: sanitizeForOutput(f.severity ?? ""),
    Title: sanitizeForOutput(f.title ?? ""),
    Type: sanitizeForOutput(f.type ?? ""),
    Resource: sanitizeForOutput(f.resources?.[0]?.type ?? ""),
    Status: sanitizeForOutput(f.status ?? ""),
  }));

  const content = `## Inspector Findings (${rows.length}, ${severity})\n\n${formatCSV(headers, rows)}`;
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, rows.length, rows.length, 0);
  return { content: trimmed, hints: ["Use tl_vulnerability_triage for prioritized remediation", "Use tl_inspector_coverage_report for scan coverage"], pagination };
};
