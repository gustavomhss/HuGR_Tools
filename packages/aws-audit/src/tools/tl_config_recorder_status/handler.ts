import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsAuditProvider } from "../../adapter/client.js";
import type { ConfigRecorderStatusParams } from "./schema.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { DescribeConfigurationRecordersCommand, DescribeConfigurationRecorderStatusCommand } from "@aws-sdk/client-config-service";

export const configRecorderStatusHandler = async (_rawParams: ConfigRecorderStatusParams, ctx: ToolContext<AwsAuditProvider>): Promise<ToolResult> => {
  const [rRecorders, rStatus] = await Promise.allSettled([
    ctx.provider.config.send(new DescribeConfigurationRecordersCommand({})),
    ctx.provider.config.send(new DescribeConfigurationRecorderStatusCommand({})),
  ]);

  const recorders = rRecorders.status === "fulfilled" ? rRecorders.value.ConfigurationRecorders ?? [] : [];
  const statuses = rStatus.status === "fulfilled" ? rStatus.value.ConfigurationRecordersStatus ?? [] : [];

  if (recorders.length === 0) throw noDataError("config recorders", "AWS Config");

  const sections: string[] = [];
  sections.push(`## AWS Config Recorders (${recorders.length})`);

  for (const rec of recorders) {
    const name = sanitizeForOutput(rec.name ?? "default");
    const st = statuses.find((s) => s.name === rec.name);
    sections.push("");
    sections.push(`### ${name}`);
    sections.push(`Recording: ${st?.recording ? "YES" : "NO"} | Last Status: ${sanitizeForOutput(st?.lastStatus ?? "unknown")}`);
    sections.push(`All Resources: ${rec.recordingGroup?.allSupported ? "YES" : "NO"} | Global: ${rec.recordingGroup?.includeGlobalResourceTypes ? "YES" : "NO"}`);
    if (st?.lastErrorCode) sections.push(`Error: ${sanitizeForOutput(st.lastErrorCode)} - ${sanitizeForOutput(st.lastErrorMessage ?? "")}`);
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

  const risks: string[] = [];
  for (const st of statuses) { if (!st.recording) risks.push(`Recorder ${sanitizeForOutput(st.name ?? "")} is NOT recording`); }

  return {
    content: trimmed,
    hints: ["Use tl_compliance_dashboard for Config rules compliance overview", ...risks.map(r => `WARNING: ${r}`)],
    pagination,
  };
};
