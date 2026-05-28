import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsAuditProvider } from "../../adapter/client.js";
import type { TrailEventSelectorsParams } from "./schema.js";
import { validateRequiredString, noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { GetEventSelectorsCommand } from "@aws-sdk/client-cloudtrail";

export const trailEventSelectorsHandler = async (rawParams: TrailEventSelectorsParams, ctx: ToolContext<AwsAuditProvider>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "trail_name");
  const params = rawParams as unknown as TrailEventSelectorsParams;

  const resp = await ctx.provider.cloudtrail.send(new GetEventSelectorsCommand({ TrailName: params.trail_name })).catch((err: Error) => {
    if (err.name === "TrailNotFoundException" || err.name === "ResourceNotFoundException") {
      throw noDataError(params.trail_name, "CloudTrail trails");
    }
    throw err;
  });

  const selectors = resp.EventSelectors ?? [];
  const advanced = resp.AdvancedEventSelectors ?? [];
  const sections: string[] = [];
  sections.push(`## Event Selectors: ${sanitizeForOutput(params.trail_name)}`);

  if (selectors.length > 0) {
    sections.push("");
    sections.push("## Basic Event Selectors");
    for (const sel of selectors) {
      sections.push(`  ReadWrite: ${sanitizeForOutput(sel.ReadWriteType ?? "All")} | Management: ${sel.IncludeManagementEvents ? "YES" : "NO"}`);
      const dr = sel.DataResources ?? [];
      if (dr.length > 0) {
        for (const d of dr) {
          sections.push(`    Data: ${sanitizeForOutput(d.Type ?? "")} (${(d.Values ?? []).length} values)`);
        }
      }
    }
  }

  if (advanced.length > 0) {
    sections.push("");
    sections.push("## Advanced Event Selectors");
    for (const adv of advanced) {
      sections.push(`  ${sanitizeForOutput(adv.Name ?? "unnamed")}: ${(adv.FieldSelectors ?? []).length} field selectors`);
    }
  }

  if (selectors.length === 0 && advanced.length === 0) {
    sections.push("No event selectors configured — trail captures all management events by default.");
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

  return {
    content: trimmed,
    hints: ["Use tl_audit_trail_health for trail health status", "Use tl_security_event_investigation for event lookup"],
    pagination,
  };
};
