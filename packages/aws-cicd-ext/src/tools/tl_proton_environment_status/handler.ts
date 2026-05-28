import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsCicdExtProvider } from "../../adapter/client.js";
import type { ProtonEnvironmentStatusParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import {
  ListEnvironmentsCommand,
  GetEnvironmentCommand,
} from "@aws-sdk/client-proton";

export const protonEnvironmentStatusHandler = async (rawParams: ProtonEnvironmentStatusParams, ctx: ToolContext<AwsCicdExtProvider>): Promise<ToolResult> => {
  const params = rawParams;

  if (params.environment_name) {
    const envResp = await ctx.provider.proton.send(
      new GetEnvironmentCommand({ name: params.environment_name }),
    );
    const env = envResp.environment;
    if (!env) throw noDataError("Proton environment", params.environment_name);

    const sections: string[] = [];
    const name = sanitizeForOutput(env.name ?? "unknown");
    const status = sanitizeForOutput(env.deploymentStatus ?? "unknown");
    const templateName = sanitizeForOutput(env.templateName ?? "");
    const templateVersion = sanitizeForOutput(env.templateMajorVersion ?? "");
    const templateMinor = sanitizeForOutput(env.templateMinorVersion ?? "");
    const arn = sanitizeForOutput(env.arn ?? "");
    const description = sanitizeForOutput(env.description ?? "");
    const protonServiceRoleArn = sanitizeForOutput(env.protonServiceRoleArn ?? "");
    const created = env.createdAt ? new Date(env.createdAt).toISOString() : "n/a";
    const lastDeployed = env.lastDeploymentAttemptedAt ? new Date(env.lastDeploymentAttemptedAt).toISOString() : "n/a";
    const statusMessage = sanitizeForOutput(env.deploymentStatusMessage ?? "");

    sections.push(`## Proton Environment: ${name}`);
    sections.push(`Status: ${status}${statusMessage ? ` (${statusMessage})` : ""}`);
    sections.push(`Template: ${templateName} v${templateVersion}.${templateMinor}`);
    sections.push(`ARN: ${arn}`);
    if (description) sections.push(`Description: ${description}`);
    sections.push(`Service Role: ${protonServiceRoleArn}`);
    sections.push(`Created: ${created} | Last Deploy: ${lastDeployed}`);

    const content = sections.join("\n");
    const budget = getTokenBudget("detailed");
    const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
    return { content: trimmed, hints: ["Use tl_proton_service_inventory to see services in this environment"], pagination };
  }

  // List all environments
  const listResp = await ctx.provider.proton.send(new ListEnvironmentsCommand({}));
  const environments = listResp.environments ?? [];
  if (environments.length === 0) throw noDataError("Proton environments", "this account/region");

  const sections: string[] = [];
  sections.push(`## Proton Environment Status (${environments.length} environments)`);
  sections.push("");

  for (const env of environments) {
    const name = sanitizeForOutput(env.name ?? "unknown");
    const status = sanitizeForOutput(env.deploymentStatus ?? "unknown");
    const templateName = sanitizeForOutput(env.templateName ?? "");
    const templateVersion = sanitizeForOutput(env.templateMajorVersion ?? "");
    const lastDeployed = env.lastDeploymentAttemptedAt ? new Date(env.lastDeploymentAttemptedAt).toISOString() : "n/a";

    sections.push(`### ${name}`);
    sections.push(`Status: ${status} | Template: ${templateName} v${templateVersion}`);
    sections.push(`Last Deploy: ${lastDeployed}`);
    sections.push("");
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, environments.length, environments.length, 0);
  const hints = ["Use tl_proton_environment_status with environment_name for detailed view"];
  return { content: trimmed, hints, pagination };
};
