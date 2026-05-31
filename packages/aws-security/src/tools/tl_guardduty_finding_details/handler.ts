import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsSecurityProvider } from "../../adapter/client.js";
import type { GuardDutyFindingDetailsParams } from "./schema.js";
import { validateRequiredString, noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { ListFindingsCommand, GetFindingsCommand } from "@aws-sdk/client-guardduty";

export const guarddutyFindingDetailsHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<AwsSecurityProvider>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "detector_id");
  const params = rawParams as GuardDutyFindingDetailsParams;

  const minSev = params.severity === "low" ? 1 : params.severity === "high" ? 7 : 4;
  const listResp = await ctx.provider.guardduty.send(new ListFindingsCommand({
    DetectorId: params.detector_id,
    FindingCriteria: { Criterion: { severity: { Gte: minSev } } },
    MaxResults: params.limit ?? 20,
    SortCriteria: { AttributeName: "severity", OrderBy: "DESC" },
  }));

  const findingIds = listResp.FindingIds ?? [];
  if (findingIds.length === 0) throw noDataError("findings", "GuardDuty");

  const getResp = await ctx.provider.guardduty.send(new GetFindingsCommand({ DetectorId: params.detector_id, FindingIds: findingIds, SortCriteria: { AttributeName: "severity", OrderBy: "DESC" } }));
  const findings = getResp.Findings ?? [];

  const headers = ["Severity", "Type", "Title", "Resource", "Updated"];
  const rows = findings.map(f => ({
    Severity: String(f.Severity ?? 0),
    Type: sanitizeForOutput(f.Type ?? ""),
    Title: sanitizeForOutput(f.Title ?? ""),
    Resource: sanitizeForOutput(f.Resource?.ResourceType ?? ""),
    Updated: sanitizeForOutput(f.UpdatedAt ?? ""),
  }));

  const content = `## GuardDuty Findings (${rows.length}, severity >= ${minSev})\n\n${formatCSV(headers, rows)}`;
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, rows.length, rows.length, 0);
  return { content: trimmed, hints: ["Use tl_threat_detection_dashboard for unified threat overview", "Use tl_security_findings_unified for cross-service findings"], pagination };
};
