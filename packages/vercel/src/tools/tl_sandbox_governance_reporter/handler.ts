import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { SandboxGovernanceReporterInput } from "./schema.js";
import type {
  SandboxGovernanceReporterParams,
  SandboxRecord,
  SandboxMetrics,
  SandboxTemplate,
  TemplateGroup,
  FleetSummary,
  SandboxListResponse,
  SandboxTemplateListResponse,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/vercel-output.js";
import { noDataError, validateRequiredString, isVercelFeatureError, featureNotAvailableResult } from "../../adapter/vercel-errors.js";
import { sanitizeForOutput } from "../../adapter/vercel-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchSandboxes(
  ctx: ToolContext<VercelClient>,
  params: { team_id: string; project_id?: string; limit: number },
): Promise<SandboxRecord[]> {
  const queryParams: Record<string, string> = {
    teamId: params.team_id,
    limit: String(params.limit ?? 100),
  };
  if (params.project_id) queryParams["project"] = params.project_id;
  const response = await ctx.provider.get<SandboxListResponse>("/v1/sandboxes", queryParams);
  return response.sandboxes ?? [];
}

async function fetchSandboxMetrics(
  ctx: ToolContext<VercelClient>,
  sandboxId: string,
  teamId: string,
): Promise<SandboxMetrics | null> {
  try {
    return await ctx.provider.get<SandboxMetrics>(
      `/v1/sandboxes/${sandboxId}/metrics`,
      { teamId },
    );
  } catch {
    return null;
  }
}

async function fetchTemplates(
  ctx: ToolContext<VercelClient>,
  teamId: string,
): Promise<SandboxTemplate[]> {
  const response = await ctx.provider.get<SandboxTemplateListResponse>(
    "/v1/sandboxes/templates",
    { teamId },
  );
  return response.templates ?? [];
}

// ─── Compute / Derive helpers ────────────────────────────────────

function groupSandboxesByTemplate(sandboxes: SandboxRecord[]): TemplateGroup[] {
  const map = new Map<string, TemplateGroup>();
  for (const sb of sandboxes) {
    const key = sb.templateId ?? "__unassigned__";
    if (!map.has(key)) {
      map.set(key, {
        templateId: key,
        sandboxIds: [],
        sandboxCount: 0,
        runningCount: 0,
        stoppedCount: 0,
        errorCount: 0,
        oldestCreatedAt: sb.createdAt,
        newestCreatedAt: sb.createdAt,
        avgCpuPct: null,
        totalUptimeHours: null,
        catalogStatus: "unknown",
        templateName: null,
      });
    }
    const group = map.get(key)!;
    group.sandboxIds.push(sb.sandboxId);
    group.sandboxCount++;
    if (sb.status === "running") group.runningCount++;
    if (sb.status === "stopped") group.stoppedCount++;
    if (sb.status === "error") group.errorCount++;
    if (sb.createdAt < group.oldestCreatedAt) group.oldestCreatedAt = sb.createdAt;
    if (sb.createdAt > group.newestCreatedAt) group.newestCreatedAt = sb.createdAt;
  }
  return Array.from(map.values());
}

function enrichWithMetrics(
  groups: TemplateGroup[],
  metricsMap: Map<string, SandboxMetrics | null>,
): TemplateGroup[] {
  return groups.map((group) => {
    const records = group.sandboxIds
      .map((id) => metricsMap.get(id) ?? null)
      .filter((m): m is SandboxMetrics => m !== null);
    if (records.length === 0) return group;
    const avgCpuPct = records.reduce((sum, m) => sum + m.cpu.usagePct, 0) / records.length;
    const totalUptimeHours = records.reduce((sum, m) => sum + m.uptimeSeconds / 3600, 0);
    return { ...group, avgCpuPct, totalUptimeHours };
  });
}

function joinWithCatalog(
  groups: TemplateGroup[],
  templates: SandboxTemplate[],
  catalogUnavailable: boolean,
): TemplateGroup[] {
  return groups.map((group) => {
    if (catalogUnavailable) return { ...group, catalogStatus: "unavailable", templateName: null };
    const match = templates.find((t) => t.id === group.templateId);
    if (!match) return { ...group, catalogStatus: "orphaned", templateName: null };
    const catalogStatus = match.status === "deprecated" ? "deprecated" : "approved";
    return { ...group, catalogStatus, templateName: match.name };
  });
}

function computeFleetSummary(groups: TemplateGroup[]): FleetSummary {
  return {
    totalSandboxes: groups.reduce((s, g) => s + g.sandboxCount, 0),
    totalRunning: groups.reduce((s, g) => s + g.runningCount, 0),
    totalStopped: groups.reduce((s, g) => s + g.stoppedCount, 0),
    totalError: groups.reduce((s, g) => s + g.errorCount, 0),
    templateGroupCount: groups.length,
    orphanedTemplateCount: groups.filter((g) => g.catalogStatus === "orphaned").length,
    deprecatedTemplateCount: groups.filter((g) => g.catalogStatus === "deprecated").length,
    unavailableComplianceCount: groups.filter((g) => g.catalogStatus === "unavailable").length,
  };
}

// ─── Handler ─────────────────────────────────────────────────────

export const sandboxGovernanceReporterHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<VercelClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as SandboxGovernanceReporterParams;
  validateRequiredString(params.team_id, "team_id");
  validateRequiredString(params.mode, "mode");

  // Step 1: Fetch sandboxes (critical) + templates (parallel, enrichment)
  const [sandboxResult, templateResult] = await Promise.allSettled([
    fetchSandboxes(ctx, { team_id: params.team_id, limit: params.limit ?? 100 }),
    fetchTemplates(ctx, params.team_id),
  ]);

  if (sandboxResult.status === "rejected") {
    const featureMsg = isVercelFeatureError(sandboxResult.reason);
    const reason = featureMsg ?? `No sandboxes data available for team ${sanitizeForOutput(params.team_id)}. The Sandboxes API may not be available for your plan or the team has no sandboxes configured.`;
    return featureNotAvailableResult("Sandbox Governance Reporter", reason);
  }

  const degraded: string[] = [];
  const rawSandboxes = sandboxResult.value;
  const templates = templateResult.status === "fulfilled" ? templateResult.value : [];
  const catalogUnavailable = templateResult.status === "rejected";
  if (catalogUnavailable) degraded.push("TemplateCatalog");

  // t1: FILTER
  let sandboxList = rawSandboxes;
  if (params.template_id) {
    sandboxList = sandboxList.filter((s) => s.templateId === params.template_id);
  }
  if (params.status_filter && params.status_filter !== "all") {
    sandboxList = sandboxList.filter((s) => s.status === params.status_filter);
  }

  if (sandboxList.length === 0) {
    return featureNotAvailableResult("Sandbox Governance Reporter", `No sandboxes found for team ${sanitizeForOutput(params.team_id)} with the current filters. Create sandboxes via the Vercel dashboard or API to see them in this report.`);
  }

  // t2: GROUP
  const groups = groupSandboxesByTemplate(sandboxList);

  // t3: ENRICH with metrics (fan-out, max 10 parallel)
  const metricsMap = new Map<string, SandboxMetrics | null>();
  const allIds = sandboxList.map((s) => s.sandboxId);
  const POOL_SIZE = 10;
  for (let i = 0; i < allIds.length; i += POOL_SIZE) {
    const batch = allIds.slice(i, i + POOL_SIZE);
    const results = await Promise.allSettled(
      batch.map((id) => fetchSandboxMetrics(ctx, id, params.team_id)),
    );
    for (let j = 0; j < batch.length; j++) {
      const r = results[j];
      metricsMap.set(batch[j]!, r?.status === "fulfilled" ? r.value : null);
    }
  }
  const enrichedGroups = enrichWithMetrics(groups, metricsMap);

  // t4: JOIN with catalog
  const withCompliance = joinWithCatalog(enrichedGroups, templates, catalogUnavailable);

  // t5: COMPUTE fleet summary
  const fleetSummary = computeFleetSummary(withCompliance);

  // t6: SORT by sandboxCount DESC, templateId ASC
  const sortedGroups = [...withCompliance].sort((a, b) => {
    const diff = b.sandboxCount - a.sandboxCount;
    return diff !== 0 ? diff : a.templateId.localeCompare(b.templateId);
  });

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = sortedGroups.length;
  const shown = sortedGroups.slice(0, maxResults);

  const contextLine = `Sandbox governance report for team ${params.team_id} — ${fleetSummary.totalSandboxes} sandboxes across ${fleetSummary.templateGroupCount} templates (mode: ${params.mode})`;

  const kvLines = [
    `Total Sandboxes: ${fleetSummary.totalSandboxes}`,
    `Running: ${fleetSummary.totalRunning}`,
    `Stopped: ${fleetSummary.totalStopped}`,
    `Error: ${fleetSummary.totalError}`,
    `Template Groups: ${fleetSummary.templateGroupCount}`,
    `Orphaned Groups: ${fleetSummary.orphanedTemplateCount}`,
    `Deprecated Groups: ${fleetSummary.deprecatedTemplateCount}`,
    `Unavailable Compliance: ${fleetSummary.unavailableComplianceCount}`,
  ].join("\n");

  const headers = [
    "templateId", "templateName", "catalogStatus",
    "sandboxCount", "runningCount", "stoppedCount", "errorCount",
    "avgCpuPct", "totalUptimeHours",
  ];
  const rows: Record<string, string>[] = shown.map((g) => ({
    "templateId": g.templateId,
    "templateName": g.templateName ?? "",
    "catalogStatus": g.catalogStatus,
    "sandboxCount": String(g.sandboxCount),
    "runningCount": String(g.runningCount),
    "stoppedCount": String(g.stoppedCount),
    "errorCount": String(g.errorCount),
    "avgCpuPct": g.avgCpuPct !== null ? g.avgCpuPct.toFixed(1) : "N/A",
    "totalUptimeHours": g.totalUptimeHours !== null ? g.totalUptimeHours.toFixed(2) : "N/A",
  }));

  const complianceIssues = withCompliance.filter(
    (g) => g.catalogStatus === "orphaned" || g.catalogStatus === "deprecated" || g.catalogStatus === "unavailable",
  );
  const issueLines = complianceIssues.length > 0
    ? complianceIssues.map((g) => `- ${g.templateId}: ${g.catalogStatus}`).join("\n")
    : "No compliance issues detected.";

  const content = [
    `## Fleet Summary\n${kvLines}`,
    `\n## Sandbox Usage by Template\n${contextLine}\n\n${formatCSV(headers, rows)}`,
    `\n## Compliance Issues\n${issueLines}`,
  ].join("\n");

  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shown.length, 0);

  // Step 4: Hints
  const hints: string[] = [
    "Sandbox status values: 'running' = actively executing, 'stopped' = idle and persisted, 'error' = failed state requiring intervention",
    "Orphaned sandboxes reference template IDs not present in the approved template catalog — review for decommission or template re-registration",
    "Deprecated template sandboxes should be migrated to a current approved template to maintain governance compliance",
  ];
  if (fleetSummary.orphanedTemplateCount > 0) {
    hints.push(`${fleetSummary.orphanedTemplateCount} template group(s) reference unknown template IDs not in the approved catalog — these sandboxes may be ungoverned`);
  }
  if (fleetSummary.deprecatedTemplateCount > 0) {
    hints.push(`${fleetSummary.deprecatedTemplateCount} template group(s) are using deprecated templates — plan migration to approved templates`);
  }
  if (fleetSummary.totalError > 0) {
    hints.push(`${fleetSummary.totalError} sandbox(es) are in error state — investigate and terminate to avoid unnecessary resource consumption`);
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable — compliance status set to 'unavailable' for all groups`);
  }

  return { content: trimmed, hints, pagination };
};

void SandboxGovernanceReporterInput;
