import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsCicdExtProvider } from "../../adapter/client.js";
import type { ProtonServiceInventoryParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import {
  ListServicesCommand,
  GetServiceCommand,
} from "@aws-sdk/client-proton";

export const protonServiceInventoryHandler = async (rawParams: ProtonServiceInventoryParams, ctx: ToolContext<AwsCicdExtProvider>): Promise<ToolResult> => {
  const params = rawParams;

  if (params.service_name) {
    const svcResp = await ctx.provider.proton.send(
      new GetServiceCommand({ name: params.service_name }),
    );
    const svc = svcResp.service;
    if (!svc) throw noDataError("Proton service", params.service_name);

    const sections: string[] = [];
    const name = sanitizeForOutput(svc.name ?? "unknown");
    const status = sanitizeForOutput(svc.status ?? "unknown");
    const templateName = sanitizeForOutput(svc.templateName ?? "");
    const arn = sanitizeForOutput(svc.arn ?? "");
    const description = sanitizeForOutput(svc.description ?? "");
    const repoUrl = sanitizeForOutput(svc.repositoryConnectionArn ?? "none");
    const branchName = sanitizeForOutput(svc.branchName ?? "none");
    const created = svc.createdAt ? new Date(svc.createdAt).toISOString() : "n/a";
    const lastModified = svc.lastModifiedAt ? new Date(svc.lastModifiedAt).toISOString() : "n/a";
    const statusMessage = sanitizeForOutput(svc.statusMessage ?? "");
    const pipelineStatus = sanitizeForOutput(svc.pipeline?.deploymentStatus ?? "n/a");

    sections.push(`## Proton Service: ${name}`);
    sections.push(`Status: ${status}${statusMessage ? ` (${statusMessage})` : ""}`);
    sections.push(`Template: ${templateName}`);
    sections.push(`ARN: ${arn}`);
    if (description) sections.push(`Description: ${description}`);
    sections.push(`Repository: ${repoUrl} | Branch: ${branchName}`);
    sections.push(`Pipeline Status: ${pipelineStatus}`);
    sections.push(`Created: ${created} | Modified: ${lastModified}`);

    const content = sections.join("\n");
    const budget = getTokenBudget("detailed");
    const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
    return { content: trimmed, hints: ["Use tl_proton_environment_status to check the environment this service runs in"], pagination };
  }

  // List all services
  const listResp = await ctx.provider.proton.send(new ListServicesCommand({}));
  const services = listResp.services ?? [];
  if (services.length === 0) throw noDataError("Proton services", "this account/region");

  const sections: string[] = [];
  sections.push(`## Proton Service Inventory (${services.length} services)`);
  sections.push("");

  for (const svc of services) {
    const name = sanitizeForOutput(svc.name ?? "unknown");
    const status = sanitizeForOutput(svc.status ?? "unknown");
    const templateName = sanitizeForOutput(svc.templateName ?? "");
    const created = svc.createdAt ? new Date(svc.createdAt).toISOString() : "n/a";

    sections.push(`### ${name}`);
    sections.push(`Status: ${status} | Template: ${templateName}`);
    sections.push(`Created: ${created}`);
    sections.push("");
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, services.length, services.length, 0);
  const hints = ["Use tl_proton_service_inventory with service_name for detailed view"];
  return { content: trimmed, hints, pagination };
};
