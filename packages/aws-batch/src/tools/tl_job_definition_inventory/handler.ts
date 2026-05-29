import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { BatchProvider } from "../../adapter/client.js";
import type { JobDefinitionInventoryParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { DescribeJobDefinitionsCommand, type JobDefinition } from "@aws-sdk/client-batch";
import type { JobDefFinding } from "./types.js";

function resolveMaxPages(env?: Record<string, unknown>): number {
  const raw = env?.["HUGR_MAX_PAGES"];
  if (typeof raw === "string") {
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 1 && n <= 200) return Math.floor(n);
  }
  return 10;
}

export const jobDefinitionInventoryHandler = async (
  params: JobDefinitionInventoryParams,
  ctx: ToolContext<BatchProvider>,
): Promise<ToolResult> => {
  const defs: JobDefinition[] = [];
  let nextToken: string | undefined = params.cursor;
  const MAX_PAGES = resolveMaxPages(ctx.env);
  let truncated = false;
  for (let page = 0; page < MAX_PAGES; page++) {
    const resp = await ctx.provider.batch.send(new DescribeJobDefinitionsCommand({
      jobDefinitionName: params.job_definition_name,
      status: params.status ?? "ACTIVE",
      maxResults: 100,
      nextToken,
    }));
    defs.push(...(resp.jobDefinitions ?? []));
    nextToken = resp.nextToken;
    if (!nextToken) break;
  }
  if (nextToken) truncated = true;

  if (defs.length === 0) {
    throw noDataError("job definitions", params.job_definition_name ? `name=${params.job_definition_name}` : "this account/region");
  }

  const findings: JobDefFinding[] = [];
  const typeCounts: Record<string, number> = {};
  const platformCounts: Record<string, number> = {};

  for (const def of defs) {
    const name = def.jobDefinitionName ?? "";
    const jType = def.type ?? "unknown";
    typeCounts[jType] = (typeCounts[jType] ?? 0) + 1;
    const platform = def.platformCapabilities?.join(",") || "EC2";
    platformCounts[platform] = (platformCounts[platform] ?? 0) + 1;

    const container = def.containerProperties;
    if (container?.privileged) {
      findings.push({ severity: "HIGH", defName: name, finding: "Container runs in privileged mode" });
    }
    if (container?.user === "root" || container?.user === "0") {
      findings.push({ severity: "MEDIUM", defName: name, finding: "Container runs as root user" });
    }
  }

  const sections: string[] = [];
  sections.push(`## Batch Job Definitions (${defs.length})`);
  sections.push("");
  sections.push("Type:");
  for (const [t, count] of Object.entries(typeCounts)) { sections.push(`  ${t}: ${count}`); }
  sections.push("Platform:");
  for (const [p, count] of Object.entries(platformCounts)) { sections.push(`  ${p}: ${count}`); }
  sections.push("");

  const maxResults = getMaxResults("concise");
  const shown = defs.slice(0, maxResults);

  const headers = ["Name", "Revision", "Type", "Status", "Image", "vCPUs", "Memory", "Platform"];
  const rows = shown.map(def => ({
    Name: sanitizeForOutput(def.jobDefinitionName ?? ""),
    Revision: `${def.revision ?? 0}`,
    Type: sanitizeForOutput(def.type ?? ""),
    Status: sanitizeForOutput(def.status ?? ""),
    Image: sanitizeForOutput((def.containerProperties?.image ?? "").slice(0, 50)),
    vCPUs: `${def.containerProperties?.vcpus ?? "-"}`,
    Memory: `${def.containerProperties?.memory ?? "-"}`,
    Platform: sanitizeForOutput(def.platformCapabilities?.join(",") ?? "EC2"),
  }));
  sections.push(formatCSV(headers, rows));

  if (findings.length > 0) {
    sections.push("");
    sections.push(`## Findings (${findings.length})`);
    for (const f of findings) { sections.push(`  [${f.severity}] ${sanitizeForOutput(f.defName)}: ${f.finding}`); }
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, defs.length, shown.length, 0);

  const baseHints: string[] = [
    "Use tl_failed_job_triage to see which job definitions have recent failures",
    "Use tl_job_queue_health to see which queues accept these definitions",
    ...(findings.length > 0 ? [`${findings.length} security finding(s) in job definitions`] : []),
  ];
  const hints = truncated
    ? [...baseHints, `Output truncated — ${defs.length} job definitions processed. Pass cursor="${nextToken}" to continue from this point.`]
    : baseHints;

  const finalPagination = truncated && nextToken
    ? { ...pagination, hasMore: true, nextCursor: nextToken }
    : pagination;
  return { content: trimmed, hints, pagination: finalPagination };
};
