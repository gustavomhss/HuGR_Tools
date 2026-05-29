import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { EC2Provider } from "../../adapter/client.js";
import type { InstanceStatusCheckParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { DescribeInstanceStatusCommand } from "@aws-sdk/client-ec2";

export const instanceStatusCheckHandler = async (
  rawParams: InstanceStatusCheckParams,
  ctx: ToolContext<EC2Provider>,
): Promise<ToolResult> => {
  const params = rawParams;

  const response = await ctx.provider.ec2.send(new DescribeInstanceStatusCommand({
    InstanceIds: params.instance_ids,
    IncludeAllInstances: params.include_all ?? true,
    MaxResults: 100,
  }));

  const statuses = response.InstanceStatuses ?? [];
  if (statuses.length === 0) {
    throw noDataError("instance statuses", "this account/region");
  }

  let failedSystem = 0;
  let failedInstance = 0;
  let impaired = 0;

  for (const s of statuses) {
    if (s.SystemStatus?.Status !== "ok" && s.SystemStatus?.Status !== "not-applicable") failedSystem++;
    if (s.InstanceStatus?.Status !== "ok" && s.InstanceStatus?.Status !== "not-applicable") failedInstance++;
    if (s.SystemStatus?.Status === "impaired" || s.InstanceStatus?.Status === "impaired") impaired++;
  }

  const sections: string[] = [];
  sections.push(`## Instance Status Checks (${statuses.length})`);
  sections.push(`System failures: ${failedSystem} | Instance failures: ${failedInstance} | Impaired: ${impaired}`);
  sections.push("");

  const maxResults = getMaxResults("concise");
  // Sort: failures first
  const sorted = [...statuses].sort((a, b) => {
    const aOk = (a.SystemStatus?.Status === "ok" && a.InstanceStatus?.Status === "ok") ? 1 : 0;
    const bOk = (b.SystemStatus?.Status === "ok" && b.InstanceStatus?.Status === "ok") ? 1 : 0;
    return aOk - bOk;
  });
  const shown = sorted.slice(0, maxResults);

  const headers = ["InstanceID", "State", "SystemStatus", "InstanceStatus", "AZ", "Events"];
  const rows = shown.map(s => ({
    InstanceID: sanitizeForOutput(s.InstanceId ?? ""),
    State: sanitizeForOutput(s.InstanceState?.Name ?? ""),
    SystemStatus: sanitizeForOutput(s.SystemStatus?.Status ?? ""),
    InstanceStatus: sanitizeForOutput(s.InstanceStatus?.Status ?? ""),
    AZ: sanitizeForOutput(s.AvailabilityZone ?? ""),
    Events: `${s.Events?.length ?? 0}`,
  }));
  sections.push(formatCSV(headers, rows));

  // Scheduled events
  const withEvents = statuses.filter(s => (s.Events ?? []).length > 0);
  if (withEvents.length > 0) {
    sections.push("");
    sections.push("## Scheduled Events");
    for (const s of withEvents) {
      for (const evt of s.Events ?? []) {
        sections.push(`  ${sanitizeForOutput(s.InstanceId ?? "")}: ${sanitizeForOutput(evt.Code ?? "")} (${sanitizeForOutput(evt.NotBefore?.toISOString().slice(0, 10) ?? "")} - ${sanitizeForOutput(evt.NotAfter?.toISOString().slice(0, 10) ?? "")})`);
      }
    }
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, statuses.length, shown.length, 0);

  const hints: string[] = [
    "Use tl_instance_health_triage for deep inspection of a failing instance",
    ...(impaired > 0 ? [`CRITICAL: ${impaired} instance(s) impaired — investigate immediately`] : []),
    ...(withEvents.length > 0 ? [`${withEvents.length} instance(s) have scheduled maintenance events`] : []),
  ];

  return { content: trimmed, hints };
};
