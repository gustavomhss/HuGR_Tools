import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsDataProvider } from "../../adapter/client.js";
import type { AthenaWorkgroupUsageParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import {
  ListWorkGroupsCommand,
  GetWorkGroupCommand,
} from "@aws-sdk/client-athena";

export const athenaWorkgroupUsageHandler = async (rawParams: AthenaWorkgroupUsageParams, ctx: ToolContext<AwsDataProvider>): Promise<ToolResult> => {
  const params = rawParams;
  const maxItems = params.limit ?? 50;

  const listResp = await ctx.provider.athena.send(new ListWorkGroupsCommand({ MaxResults: Math.min(maxItems, 50) }));
  const workgroups = listResp.WorkGroups ?? [];

  if (workgroups.length === 0) {
    throw noDataError("Athena workgroups", "this account/region");
  }

  // Fetch details for each workgroup (best-effort, parallel)
  const detailPromises = workgroups.map(wg =>
    ctx.provider.athena.send(new GetWorkGroupCommand({ WorkGroup: wg.Name! }))
      .then(r => r.WorkGroup ?? null)
      .catch(() => null),
  );
  const details = await Promise.all(detailPromises);

  // State distribution
  const stateCounts: Record<string, number> = {};
  const engineCounts: Record<string, number> = {};
  for (const wg of workgroups) {
    const state = wg.State ?? "UNKNOWN";
    stateCounts[state] = (stateCounts[state] ?? 0) + 1;
    const engine = wg.EngineVersion?.EffectiveEngineVersion ?? "Athena";
    engineCounts[engine] = (engineCounts[engine] ?? 0) + 1;
  }

  const sections: string[] = [];
  sections.push(`## Athena Workgroups (${workgroups.length})`);
  sections.push("");

  sections.push("State Distribution:");
  for (const [state, count] of Object.entries(stateCounts)) {
    sections.push(`  ${state}: ${count}`);
  }
  sections.push("");

  sections.push("Engine Distribution:");
  for (const [engine, count] of Object.entries(engineCounts)) {
    sections.push(`  ${engine}: ${count}`);
  }
  sections.push("");

  const maxResults = getMaxResults("concise");
  const shown = workgroups.slice(0, maxResults);

  const headers = ["Name", "State", "Engine", "OutputLocation", "BytesLimit", "EnforceConfig"];
  const rows = shown.map((wg, i) => {
    const detail = details[i];
    const cfg = detail?.Configuration;
    const outputLoc = cfg?.ResultConfiguration?.OutputLocation ?? "N/A";
    const shortLoc = outputLoc.length > 40 ? outputLoc.slice(0, 37) + "..." : outputLoc;
    const bytesLimit = cfg?.BytesScannedCutoffPerQuery;
    const bytesStr = bytesLimit ? `${(bytesLimit / (1024 * 1024 * 1024)).toFixed(1)}GB` : "none";
    const enforce = cfg?.EnforceWorkGroupConfiguration ?? false;

    return {
      Name: sanitizeForOutput(wg.Name ?? ""),
      State: sanitizeForOutput(wg.State ?? "UNKNOWN"),
      Engine: sanitizeForOutput(wg.EngineVersion?.EffectiveEngineVersion ?? "Athena"),
      OutputLocation: sanitizeForOutput(shortLoc),
      BytesLimit: bytesStr,
      EnforceConfig: enforce ? "yes" : "no",
    };
  });

  sections.push(formatCSV(headers, rows));

  // Cost control warnings
  const noLimit = details.filter(d => !d?.Configuration?.BytesScannedCutoffPerQuery);
  if (noLimit.length > 0) {
    sections.push("");
    sections.push(`WARNING: ${noLimit.length} workgroup(s) have no BytesScannedCutoffPerQuery — risk of runaway costs`);
  }

  const noEnforce = details.filter(d => !d?.Configuration?.EnforceWorkGroupConfiguration);
  if (noEnforce.length > 0) {
    sections.push(`WARNING: ${noEnforce.length} workgroup(s) do not enforce configuration — users can override settings`);
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, workgroups.length, shown.length, 0);

  const hints: string[] = [
    "Use tl_athena_query_performance to analyze query patterns per workgroup",
    "Use tl_athena_data_catalog to inspect catalog configuration",
    ...(noLimit.length > 0 ? ["Set BytesScannedCutoffPerQuery to control Athena costs"] : []),
    ...(noEnforce.length > 0 ? ["Enable EnforceWorkGroupConfiguration to prevent user overrides"] : []),
  ];

  return { content: trimmed, hints, pagination };
};
