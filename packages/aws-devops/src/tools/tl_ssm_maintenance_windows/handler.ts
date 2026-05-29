import type { ToolContext } from "@hugr/kernel/tool";
import type { AwsDevopsProvider } from "../../adapter/client.js";
import type { SsmMaintenanceWindowsParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { DescribeMaintenanceWindowsCommand } from "@aws-sdk/client-ssm";

export const ssmMaintenanceWindowsHandler = async (_rawParams: SsmMaintenanceWindowsParams, ctx: ToolContext<AwsDevopsProvider>) => {
  const resp = await ctx.provider.ssm.send(new DescribeMaintenanceWindowsCommand({}));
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
