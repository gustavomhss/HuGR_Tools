import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import { buildIncidentContext, infraClientsFromContext, parseParams, toToolResult } from "@hugr-datadog/shared/incident";
import type { VercelClient } from "../../adapter/client.js";
import { VercelReader } from "../../incident/reader.js";
import { runDeploymentFailureTriage } from "./run.js";
import { DeploymentFailureTriageInput } from "./schema.js";

/**
 * Validates params, builds provider clients (Vercel required; Cloudflare/Datadog optional BYOK headers) and runs the triage.
 * v1 params `project_id_or_name`, `team_id` are unchanged; `limit` is accepted and ignored.
 */
export async function deploymentFailureTriageHandler(
  rawParams: Record<string, unknown>,
  ctx: ToolContext<VercelClient>,
): Promise<ToolResult> {
  const ictx = buildIncidentContext(ctx, { vercel: new VercelReader(ctx.provider), ...infraClientsFromContext(ctx) });
  return toToolResult(await runDeploymentFailureTriage(parseParams(DeploymentFailureTriageInput, rawParams), ictx));
}
