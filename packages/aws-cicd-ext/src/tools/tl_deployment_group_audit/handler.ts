import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsCicdExtProvider } from "../../adapter/client.js";
import type { DeploymentGroupAuditParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError, validateRequiredString } from "../../formatter/errors.js";
import {
  ListDeploymentGroupsCommand,
  GetDeploymentGroupCommand,
} from "@aws-sdk/client-codedeploy";

export const deploymentGroupAuditHandler = async (rawParams: DeploymentGroupAuditParams, ctx: ToolContext<AwsCicdExtProvider>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "application_name");
  const params = rawParams;

  let groupNames: string[] = [];

  if (params.deployment_group_name) {
    groupNames = [params.deployment_group_name];
  } else {
    const listResp = await ctx.provider.codedeploy.send(
      new ListDeploymentGroupsCommand({ applicationName: params.application_name }),
    );
    groupNames = listResp.deploymentGroups ?? [];
  }

  if (groupNames.length === 0) throw noDataError("deployment groups", params.application_name);

  const sections: string[] = [];
  sections.push(`## Deployment Group Audit: ${sanitizeForOutput(params.application_name)} (${groupNames.length} groups)`);

  for (const gName of groupNames) {
    const grpResp = await ctx.provider.codedeploy.send(
      new GetDeploymentGroupCommand({
        applicationName: params.application_name,
        deploymentGroupName: gName,
      }),
    );
    const grp = grpResp.deploymentGroupInfo;
    if (!grp) continue;

    const name = sanitizeForOutput(grp.deploymentGroupName ?? "unknown");
    const deploymentConfigName = sanitizeForOutput(grp.deploymentConfigName ?? "");
    const computePlatform = sanitizeForOutput(grp.computePlatform ?? "unknown");
    const serviceRoleArn = sanitizeForOutput(grp.serviceRoleArn ?? "");

    sections.push("");
    sections.push(`### ${name}`);
    sections.push(`Config: ${deploymentConfigName} | Platform: ${computePlatform}`);
    sections.push(`Service Role: ${serviceRoleArn}`);

    // Auto rollback config
    const rollback = grp.autoRollbackConfiguration;
    if (rollback) {
      const enabled = rollback.enabled ? "enabled" : "disabled";
      const events = (rollback.events ?? []).join(", ");
      sections.push(`Auto Rollback: ${enabled} (${events || "no events"})`);
    }

    // Blue/green deployment style
    const style = grp.deploymentStyle;
    if (style) {
      sections.push(`Deployment Type: ${sanitizeForOutput(style.deploymentType ?? "")} | Option: ${sanitizeForOutput(style.deploymentOption ?? "")}`);
    }

    // Alarm config
    const alarms = grp.alarmConfiguration;
    if (alarms?.enabled) {
      const alarmNames = (alarms.alarms ?? []).map(a => sanitizeForOutput(a.name ?? "")).join(", ");
      sections.push(`Alarms: ${alarmNames || "none configured"}`);
    }

    // Target instances (EC2 tag filters)
    const ec2Tags = grp.ec2TagFilters ?? [];
    if (ec2Tags.length > 0) {
      const tags = ec2Tags.map(t => `${sanitizeForOutput(t.Key ?? "")}=${sanitizeForOutput(t.Value ?? "")}`).join(", ");
      sections.push(`EC2 Tags: ${tags}`);
    }

    // ECS services
    const ecsServices = grp.ecsServices ?? [];
    if (ecsServices.length > 0) {
      const svcs = ecsServices.map(s => `${sanitizeForOutput(s.clusterName ?? "")}/${sanitizeForOutput(s.serviceName ?? "")}`).join(", ");
      sections.push(`ECS Services: ${svcs}`);
    }

    sections.push("");
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, groupNames.length, groupNames.length, 0);
  const hints = ["Use tl_deployment_health to check recent deployment status for this group"];
  return { content: trimmed, hints, pagination };
};
