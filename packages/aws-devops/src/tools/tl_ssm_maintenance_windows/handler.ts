import type { ToolHandler } from "../../server.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { DescribeMaintenanceWindowsCommand } from "@aws-sdk/client-ssm";

export const ssmMaintenanceWindowsHandler: ToolHandler = async (_rawParams, ctx) => {
  const resp = await ctx.ssm.send(new DescribeMaintenanceWindowsCommand({}));
  const windows = resp.WindowIdentities ?? [];
  const sections: string[] = [];
  sections.push(`## SSM Maintenance Windows (${windows.length})`);
  for (const w of windows) {
    const name = sanitizeForOutput(w.Name ?? "");
    const schedule = sanitizeForOutput(w.Schedule ?? "");
    const enabled = w.Enabled ? "enabled" : "disabled";
    sections.push(`  ${name}: ${schedule} (${enabled})`);
  }
  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_ssm_fleet_compliance for instance status"], pagination };
};
