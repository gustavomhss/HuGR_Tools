import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { SandboxIncidentInspectorInput } from "./schema.js";
import type {
  SandboxIncidentInspectorParams,
  SandboxItem,
  SandboxDetail,
  SandboxCommand,
  EnrichedCommand,
  SandboxMetrics,
  EnrichedSandbox,
  FleetStats,
} from "./types.js";
import { formatCSV } from "../../adapter/vercel-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/vercel-output.js";
import { noDataError, validateRequiredString } from "../../adapter/vercel-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchSandboxes(
  ctx: ToolContext<VercelClient>,
  params: { team_id?: string; project_id?: string; limit?: number },
): Promise<SandboxItem[]> {
  const queryParams: Record<string, string> = {};
  if (params.team_id) queryParams["teamId"] = params.team_id;
  if (params.project_id) queryParams["project"] = params.project_id;
  if (params.limit != null) queryParams["limit"] = String(params.limit);
  const response = await ctx.provider.get<{ sandboxes: SandboxItem[] }>(
    "/v1/sandboxes",
    queryParams,
  );
  return response.sandboxes ?? [];
}

async function fetchSandboxDetail(
  ctx: ToolContext<VercelClient>,
  sandboxId: string,
): Promise<SandboxDetail | null> {
  try {
    return await ctx.provider.get<SandboxDetail>(`/v1/sandboxes/${sandboxId}`);
  } catch {
    return null;
  }
}

async function fetchSandboxCommands(
  ctx: ToolContext<VercelClient>,
  sandboxId: string,
): Promise<SandboxCommand[]> {
  try {
    const response = await ctx.provider.get<{ commands: SandboxCommand[] }>(
      `/v1/sandboxes/${sandboxId}/cmd`,
    );
    return response.commands ?? [];
  } catch {
    return [];
  }
}

async function fetchSandboxMetrics(
  _ctx: ToolContext<VercelClient>,
  _sandboxId: string,
): Promise<SandboxMetrics | null> {
  // No /v1/sandboxes/{id}/metrics endpoint exists in the Vercel API
  // Metrics (CPU, memory, disk) are not available via the REST API
  return null;
}

// ─── Compute / Derive helpers ────────────────────────────────────

function computeAgeHours(createdAt: string): number {
  return (Date.now() - new Date(createdAt).getTime()) / 3600000;
}

function filterSandboxes(
  sandboxes: SandboxItem[],
  mode: string,
  ageThresholdHours: number,
): SandboxItem[] {
  if (mode === "incident") {
    return sandboxes.filter((s) => s.status === "running");
  }
  if (mode === "orphan_cleanup") {
    const thresholdMs = ageThresholdHours * 3600 * 1000;
    return sandboxes.filter(
      (s) => Date.now() - new Date(s.createdAt).getTime() > thresholdMs,
    );
  }
  return sandboxes;
}

function sortSandboxes(sandboxes: SandboxItem[], mode: string): SandboxItem[] {
  const copy = [...sandboxes];
  if (mode === "orphan_cleanup") {
    copy.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  } else if (mode === "incident") {
    copy.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  } else {
    copy.sort((a, b) => {
      const statusCmp = a.status.localeCompare(b.status);
      return statusCmp !== 0
        ? statusCmp
        : new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
  }
  return copy.slice(0, 20);
}

function enrichCommands(commands: SandboxCommand[]): EnrichedCommand[] {
  return commands.map((cmd) => {
    const ageSeconds = Math.floor((Date.now() - new Date(cmd.createdAt).getTime()) / 1000);
    return { ...cmd, ageSeconds, hangingVerdict: cmd.status === "running" && ageSeconds > 300 };
  });
}

function computeFleetStats(
  allSandboxes: SandboxItem[],
  filtered: SandboxItem[],
  mode: string,
  ageThresholdHours: number,
  enriched: EnrichedSandbox | null,
  metrics: SandboxMetrics | null,
): FleetStats {
  const running = allSandboxes.filter((s) => s.status === "running").length;
  const suspended = allSandboxes.filter((s) => s.status === "suspended").length;
  const stopped = allSandboxes.filter((s) => s.status === "stopped").length;

  const orphanCandidates =
    mode === "orphan_cleanup"
      ? filtered.length
      : allSandboxes.filter(
          (s) => Date.now() - new Date(s.createdAt).getTime() > ageThresholdHours * 3600000,
        ).length;

  const hangingCommandCount =
    enriched != null
      ? enriched.enrichedCommands.filter((c) => c.hangingVerdict).length
      : 0;

  const stats: FleetStats = {
    total: allSandboxes.length,
    running,
    suspended,
    stopped,
    orphanCandidates,
    hangingCommandCount,
  };

  if (metrics != null) {
    stats.cpuUsage = metrics.cpuUsage;
    stats.memoryUsage = metrics.memoryUsage;
    stats.diskUsage = metrics.diskUsage;
  }

  return stats;
}

function buildRecommendations(
  mode: string,
  fleetStats: FleetStats,
  enriched: EnrichedSandbox | null,
  ageThresholdHours: number,
): string[] {
  const recs: string[] = [];

  if (mode === "incident" && enriched != null) {
    for (const cmd of enriched.enrichedCommands.filter((c) => c.hangingVerdict)) {
      recs.push(
        `Kill hanging command ${cmd.cmdId} in sandbox ${enriched.sandboxId} using POST /v1/sandboxes/${enriched.sandboxId}/${cmd.cmdId}/kill`,
      );
    }
  }

  if (mode === "orphan_cleanup" && fleetStats.orphanCandidates > 0) {
    recs.push(
      `Delete ${fleetStats.orphanCandidates} orphaned sandboxes older than ${ageThresholdHours}h to reclaim quota using DELETE /v1/sandboxes/{sandboxId}`,
    );
  }

  if (mode === "quota_diagnosis" && fleetStats.running > 10) {
    recs.push(
      `Review running sandbox count (${fleetStats.running}) against team quota limits — consider suspending idle sandboxes`,
    );
  }

  return recs;
}

function buildDetectedIssuesTable(sandboxes: SandboxItem[], mode: string): string {
  if (sandboxes.length === 0) return "No issues detected.";
  const headers = ["Sandbox ID", "Status", "Age (hours)", "Template", "Issue"];
  const rows: Record<string, string>[] = sandboxes.map((s) => {
    const ageH = computeAgeHours(s.createdAt).toFixed(1);
    const issue =
      mode === "incident"
        ? "Running sandbox"
        : mode === "orphan_cleanup"
          ? "Orphan candidate"
          : s.status;
    return {
      "Sandbox ID": s.sandboxId,
      "Status": s.status,
      "Age (hours)": ageH,
      "Template": s.templateId,
      "Issue": issue,
    };
  });
  return formatCSV(headers, rows);
}

function buildCommandAnalysisTable(enriched: EnrichedSandbox | null): string {
  if (enriched == null || enriched.enrichedCommands.length === 0) return "";
  const headers = ["Command ID", "Command", "Status", "Age (s)", "Verdict"];
  const rows: Record<string, string>[] = enriched.enrichedCommands.map((c) => ({
    "Command ID": c.cmdId,
    "Command": c.cmd,
    "Status": c.status,
    "Age (s)": String(c.ageSeconds),
    "Verdict": c.hangingVerdict ? "HANGING" : "ok",
  }));
  return formatCSV(headers, rows);
}

// ─── Handler ─────────────────────────────────────────────────────

export const sandboxIncidentInspectorHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<VercelClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as SandboxIncidentInspectorParams;
  validateRequiredString(params.mode, "mode");
  const ageThresholdHours = params.age_threshold_hours ?? 24;

  // ── Step 1: Fetch — c1 is CRITICAL ─────────────────────────
  const allSandboxes = await fetchSandboxes(ctx, {
    team_id: params.team_id,
    project_id: params.project_id,
    limit: params.limit,
  });

  // t1 + t2: filter and sort
  const filtered = filterSandboxes(allSandboxes, params.mode, ageThresholdHours);
  const sorted = sortSandboxes(filtered, params.mode);

  // Determine which sandboxId to drill into (c2)
  const targetId = params.sandbox_id ?? sorted[0]?.sandboxId ?? null;

  // c2: fetch detail for target sandbox
  const detail: SandboxDetail | null = targetId != null
    ? await fetchSandboxDetail(ctx, targetId)
    : null;

  // c3 + c4 in parallel (both depend on c2's sandboxId)
  let enriched: EnrichedSandbox | null = null;
  let metrics: SandboxMetrics | null = null;
  const degraded: string[] = [];

  if (detail != null) {
    const [rCmds, rMetrics] = await Promise.allSettled([
      fetchSandboxCommands(ctx, detail.sandboxId),
      fetchSandboxMetrics(ctx, detail.sandboxId),
    ]);

    const commands = rCmds.status === "fulfilled" ? rCmds.value : [];
    if (rCmds.status === "rejected") degraded.push("SandboxCommands");

    metrics = rMetrics.status === "fulfilled" ? rMetrics.value : null;
    if (rMetrics.status === "rejected") degraded.push("SandboxMetrics");

    // t3: enrich
    const enrichedCommands = enrichCommands(commands);
    enriched = { ...detail, enrichedCommands };
  }

  // t4: fleet stats
  const fleetStats = computeFleetStats(
    allSandboxes, filtered, params.mode, ageThresholdHours, enriched, metrics,
  );

  // t5: recommendations
  const recommendations = buildRecommendations(
    params.mode, fleetStats, enriched, ageThresholdHours,
  );

  // ── Step 3: Format output ───────────────────────────────────
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const shownSandboxes = sorted.slice(0, maxResults);
  const total = sorted.length;

  const teamLabel = params.team_id ?? "personal";
  const contextLine = `Inspecting ${allSandboxes.length} sandboxes in ${params.mode} mode | Team: ${teamLabel}`;

  const kvLines = [
    `Total: ${fleetStats.total}`,
    `Running: ${fleetStats.running}`,
    `Suspended: ${fleetStats.suspended}`,
    `Stopped: ${fleetStats.stopped}`,
    `Orphan Candidates: ${fleetStats.orphanCandidates}`,
    `Hanging Commands: ${fleetStats.hangingCommandCount}`,
    ...(fleetStats.cpuUsage != null ? [`CPU Usage: ${fleetStats.cpuUsage}%`] : []),
    ...(fleetStats.memoryUsage != null ? [`Memory Usage: ${fleetStats.memoryUsage}%`] : []),
    ...(fleetStats.diskUsage != null ? [`Disk Usage: ${fleetStats.diskUsage}%`] : []),
  ].join("\n");

  const detectedTable = buildDetectedIssuesTable(shownSandboxes, params.mode);
  const commandTable = buildCommandAnalysisTable(enriched);

  const recLines =
    recommendations.length > 0
      ? recommendations.map((r) => `- ${r}`).join("\n")
      : "No recommendations at this time.";

  let content =
    `${contextLine}\n\n## Fleet Overview\n${kvLines}\n\n## Detected Issues\n${detectedTable}`;
  if (commandTable.length > 0) {
    content += `\n\n## Command Analysis\n${commandTable}`;
  }
  content += `\n\n## Recommendations\n${recLines}`;

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, total, shownSandboxes.length, 0,
  );

  // ── Step 4: Hints ───────────────────────────────────────────
  const hints: string[] = [
    "Sandbox status values: 'running' = active and executing commands, 'suspended' = idle/paused, 'stopped' = terminated",
    "Sandboxes are ephemeral compute environments — orphaned sandboxes may consume quota even when no commands are actively running",
    "Commands in 'running' status for longer than 5 minutes (300 seconds) are classified as 'hanging' by this tool",
  ];

  if (fleetStats.orphanCandidates > 0) {
    hints.push(
      `${fleetStats.orphanCandidates} orphaned sandboxes older than ${ageThresholdHours}h detected — review the Detected Issues table for cleanup candidates to reclaim quota`,
    );
  }
  if (fleetStats.hangingCommandCount > 0) {
    hints.push(
      `${fleetStats.hangingCommandCount} commands appear hung (running > 5 minutes) — use POST /v1/sandboxes/{sandboxId}/{cmdId}/kill to terminate`,
    );
  }
  if (fleetStats.running > 10) {
    hints.push(
      `${fleetStats.running} sandboxes currently running — verify this count is within team quota limits before provisioning more`,
    );
  }
  if (enriched === null && params.sandbox_id != null) {
    hints.push(
      `Sandbox ${params.sandbox_id} was not found or is inaccessible — verify the sandbox ID and team_id scoping`,
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};

void SandboxIncidentInspectorInput;
