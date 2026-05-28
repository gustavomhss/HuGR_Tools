import type { ToolContext } from "@hugr/kernel/tool";
import type { AwsDevopsProvider } from "../../adapter/client.js";
import type { SsmFleetComplianceParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { DescribeInstanceInformationCommand } from "@aws-sdk/client-ssm";

export const ssmFleetComplianceHandler = async (rawParams: SsmFleetComplianceParams, ctx: ToolContext<AwsDevopsProvider>) => {
  const params = rawParams;
  const resp = await ctx.provider.ssm.send(new DescribeInstanceInformationCommand({ MaxResults: params.max_instances ?? 50 }));
  const instances = resp.InstanceInformationList ?? [];
  if (instances.length === 0) throw noDataError("managed instances", "this account/region");

  const sections: string[] = [];
  sections.push(`## SSM Fleet Compliance (${instances.length})`);
  for (const inst of instances) {
    const id = sanitizeForOutput(inst.InstanceId ?? "");
    const status = sanitizeForOutput(inst.PingStatus ?? "");
    const version = sanitizeForOutput(inst.AgentVersion ?? "");
    const platform = sanitizeForOutput(inst.PlatformName ?? "");
    sections.push(`  ${id}: ${status} (agent ${version}, ${platform})`);
  }
  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_ssm_maintenance_windows for maintenance schedules"], pagination };
};
