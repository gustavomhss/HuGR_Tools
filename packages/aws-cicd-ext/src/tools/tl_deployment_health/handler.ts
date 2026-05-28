import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsCicdExtProvider } from "../../adapter/client.js";
import type { DeploymentHealthParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError, validateRequiredString } from "../../formatter/errors.js";
import {
  ListDeploymentsCommand,
  GetDeploymentCommand,
  BatchGetDeploymentInstancesCommand,
} from "@aws-sdk/client-codedeploy";

export const deploymentHealthHandler = async (rawParams: DeploymentHealthParams, ctx: ToolContext<AwsCicdExtProvider>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "application_name");
  const params = rawParams;

  let deploymentIds: string[] = [];

  if (params.deployment_id) {
    deploymentIds = [params.deployment_id];
  } else {
    const listResp = await ctx.provider.codedeploy.send(
      new ListDeploymentsCommand({ applicationName: params.application_name }),
    );
    deploymentIds = (listResp.deployments ?? []).slice(0, 10);
  }

  if (deploymentIds.length === 0) throw noDataError("deployments", params.application_name);

  const sections: string[] = [];
  sections.push(`## Deployment Health: ${sanitizeForOutput(params.application_name)} (${deploymentIds.length} deployments)`);

  for (const depId of deploymentIds) {
    const depResp = await ctx.provider.codedeploy.send(
      new GetDeploymentCommand({ deploymentId: depId }),
    );
    const dep = depResp.deploymentInfo;
    if (!dep) continue;

    const id = sanitizeForOutput(dep.deploymentId ?? "unknown");
    const status = sanitizeForOutput(dep.status ?? "unknown");
    const group = sanitizeForOutput(dep.deploymentGroupName ?? "");
    const creator = sanitizeForOutput(dep.creator ?? "");
    const createTime = dep.createTime ? new Date(dep.createTime).toISOString() : "n/a";
    const completeTime = dep.completeTime ? new Date(dep.completeTime).toISOString() : "in progress";
    const description = sanitizeForOutput(dep.description ?? "");

    const overview = dep.deploymentOverview;
    const succeeded = overview?.Succeeded ?? 0;
    const failed = overview?.Failed ?? 0;
    const inProgress = overview?.InProgress ?? 0;
    const skipped = overview?.Skipped ?? 0;
    const pending = overview?.Pending ?? 0;

    sections.push("");
    sections.push(`### ${id} (${status})`);
    sections.push(`Group: ${group} | Creator: ${creator}`);
    sections.push(`Created: ${createTime} | Completed: ${completeTime}`);
    if (description) sections.push(`Description: ${description}`);
    sections.push(`Instances: OK:${succeeded} FAIL:${failed} IN_PROGRESS:${inProgress} SKIP:${skipped} PENDING:${pending}`);
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, deploymentIds.length, deploymentIds.length, 0);
  const hints = ["Use tl_deployment_group_audit to inspect deployment group configuration"];
  return { content: trimmed, hints, pagination };
};
