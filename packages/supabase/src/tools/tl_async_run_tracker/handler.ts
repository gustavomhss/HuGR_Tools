// ─── Imports ─────────────────────────────────────────────────────

import type { ToolContext } from "@hugr/kernel/tool";
import type { ToolResult } from "../../types/index.js";
import type { SupabaseProvider } from "../../adapter/client.js";
import { AsyncRunTrackerInput } from "./schema.js";
import type {
  AsyncRunTrackerParams,
  ActionRunSummary,
  ActionRunDetail,
  LogEntry,
  ProjectDetail,
  HealthService,
  BranchDetail,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/supabase-output.js";
import { noDataError } from "../../adapter/supabase-errors.js";

// ─── Internal types ───────────────────────────────────────────────

interface StallAnalysis {
  stallDurationSeconds: number | null;
  failurePointExcerpt: string | null;
  logCount: number;
  lastLogEntries: LogEntry[];
}

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchActionRuns(
  ctx: ToolContext<SupabaseProvider>,
  params: { ref: string },
): Promise<ActionRunSummary[]> {
  return ctx.provider.supabase.get<ActionRunSummary[]>(`/v1/projects/${params.ref}/actions`, {});
}

async function fetchActionRunDetail(
  ctx: ToolContext<SupabaseProvider>,
  params: { ref: string; run_id: string },
): Promise<ActionRunDetail> {
  return ctx.provider.supabase.get<ActionRunDetail>(
    `/v1/projects/${params.ref}/actions/${params.run_id}`,
    {},
  );
}

async function fetchActionRunLogs(
  ctx: ToolContext<SupabaseProvider>,
  params: { ref: string; run_id: string },
): Promise<LogEntry[]> {
  return ctx.provider.supabase.get<LogEntry[]>(
    `/v1/projects/${params.ref}/actions/${params.run_id}/logs`,
    {},
  );
}

async function fetchProject(
  ctx: ToolContext<SupabaseProvider>,
  params: { ref: string },
): Promise<ProjectDetail | null> {
  return ctx.provider.supabase.get<ProjectDetail | null>(`/v1/projects/${params.ref}`, {});
}

async function fetchProjectHealth(
  ctx: ToolContext<SupabaseProvider>,
  params: { ref: string },
): Promise<HealthService[]> {
  return ctx.provider.supabase.get<HealthService[]>(`/v1/projects/${params.ref}/health`, {});
}

async function fetchBranch(
  ctx: ToolContext<SupabaseProvider>,
  branchId: string,
): Promise<BranchDetail | null> {
  return ctx.provider.supabase.get<BranchDetail | null>(`/v1/branches/${branchId}`, {});
}

// ─── Compute / Derive helpers ──────────────────────────────────────

function resolveTargetRunId(runs: ActionRunSummary[], runId?: string | null): string {
  if (runId) return runId;
  const sorted = [...runs].sort((a, b) => b.created_at.localeCompare(a.created_at));
  return sorted.find(r => r.status === "RUNNING")?.id ?? sorted[0]?.id ?? "";
}

function computeStallAnalysis(logs: LogEntry[]): StallAnalysis {
  const meaningful = logs.filter(e => !/^\s*$/.test(e.message));
  const sorted = [...meaningful].sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  const lastMeaningful = sorted[0] ?? null;
  const stallDurationSeconds = lastMeaningful
    ? Math.floor((Date.now() - new Date(lastMeaningful.timestamp).getTime()) / 1000)
    : null;
  const failurePoint = [...logs].reverse().find(
    e =>
      e.level === "ERROR" ||
      e.level === "FATAL" ||
      e.message.toLowerCase().includes("error") ||
      e.message.toLowerCase().includes("failed") ||
      e.message.toLowerCase().includes("exception"),
  );
  return {
    stallDurationSeconds,
    failurePointExcerpt: failurePoint?.message?.slice(0, 500) ?? null,
    logCount: logs.length,
    lastLogEntries: logs.slice(-5),
  };
}

function deriveComputedState(status: string, stallDurationSeconds: number | null): string {
  if (status === "RUNNING" && stallDurationSeconds !== null && stallDurationSeconds > 300) {
    return "STALLED";
  }
  return status;
}

// ─── Format helpers ───────────────────────────────────────────────

function buildRunStatusSection(
  run: ActionRunDetail,
  computedState: string,
  elapsedSeconds: number,
  stall: StallAnalysis,
): string {
  return [
    "## Run Status",
    `Run ID: ${run.id}`,
    `Type: ${run.type}`,
    `State: ${computedState}`,
    `Original Status: ${run.status}`,
    `Elapsed: ${elapsedSeconds}s`,
    `Stall Duration: ${stall.stallDurationSeconds !== null ? `${stall.stallDurationSeconds}s` : "n/a"}`,
    `Failure Point: ${stall.failurePointExcerpt ?? "none"}`,
  ].join("\n");
}

function buildStallAnalysisSection(stall: StallAnalysis): string {
  const lastLogs = stall.lastLogEntries
    .map(e => `  [${e.level}] ${e.timestamp}: ${e.message}`)
    .join("\n");
  return [
    "## Stall Analysis",
    `Log Count: ${stall.logCount}`,
    `Stall Duration: ${stall.stallDurationSeconds !== null ? `${stall.stallDurationSeconds}s` : "n/a"}`,
    stall.logCount > 0 ? `Last Log Entries:\n${lastLogs}` : "No log entries",
  ].join("\n");
}

function buildProjectHealthSection(services: HealthService[], maxResults: number): string {
  if (services.length === 0) return "## Project Health\nNo health data available";
  const shown = services.slice(0, maxResults);
  const headers = ["Service", "Status", "Error"];
  const rows: Record<string, string>[] = shown.map(s => ({
    "Service": s.name,
    "Status": s.status,
    "Error": s.error ?? "",
  }));
  return `## Project Health\n${formatCSV(headers, rows)}`;
}

function buildBranchHealthSection(branch: BranchDetail | null): string {
  return [
    "## Branch Health",
    `Branch Name: ${branch?.name ?? "none"}`,
    `Branch Status: ${branch?.status ?? "none"}`,
    `Branch Project Ref: ${branch?.project_ref ?? "none"}`,
  ].join("\n");
}

function buildEvidenceSection(
  run: ActionRunDetail,
  computedState: string,
  elapsedSeconds: number,
  stall: StallAnalysis,
  project: ProjectDetail | null,
  projectHealthDegraded: boolean,
  branch: BranchDetail | null,
): string {
  const lastLogsStr = stall.lastLogEntries
    .map(e => `    [${e.level}] ${e.timestamp}: ${e.message}`)
    .join("\n");
  return [
    "## Evidence Package",
    `- run_id: ${run.id}`,
    `- computed_state: ${computedState}`,
    `- elapsed_seconds: ${elapsedSeconds}`,
    `- stall_duration_seconds: ${stall.stallDurationSeconds ?? "null"}`,
    `- failure_point: ${stall.failurePointExcerpt ?? "null"}`,
    `- log_count: ${stall.logCount}`,
    stall.lastLogEntries.length > 0 ? `- last_log_entries:\n${lastLogsStr}` : "- last_log_entries: none",
    `- project.name: ${project?.name ?? "null"}`,
    `- project.status: ${project?.status ?? "null"}`,
    `- project.health_degraded: ${projectHealthDegraded}`,
    `- branch.name: ${branch?.name ?? "null"}`,
    `- branch.status: ${branch?.status ?? "null"}`,
  ].join("\n");
}

function buildHints(
  runId: string,
  computedState: string,
  stallSeconds: number | null,
  failureExcerpt: string | null,
  projectHealthDegraded: boolean,
  ref: string,
  branch: BranchDetail | null,
  degraded: string[],
): string[] {
  const hints: string[] = [
    "ActionRun status values: RUNNING = operation in progress, COMPLETED = finished successfully, FAILED = terminated with errors",
    "STALLED is a derived state: run reports RUNNING but no meaningful log activity has occurred for more than 300 seconds",
    "ActionRun log endpoint returns all entries with no server-side filtering or pagination — full log download is required for stall analysis",
    "Async operation types: restore (point-in-time recovery), postgres_upgrade, branch_merge",
  ];
  if (computedState === "STALLED" && stallSeconds !== null) {
    hints.push(
      `Run ${runId} has produced no meaningful log activity for ${stallSeconds}s — escalation is recommended if stall exceeds your SLA threshold`,
    );
  }
  if (computedState === "FAILED" && failureExcerpt !== null) {
    hints.push(`Failure point detected in run logs: ${failureExcerpt}`);
  }
  if (projectHealthDegraded) {
    hints.push(
      `Project ${ref} has degraded services — review the Project Health section before escalating or retrying the operation`,
    );
  }
  if (branch !== null && branch.status !== "ACTIVE") {
    hints.push(
      `Branch ${branch.name} is in state ${branch.status} — merge queue may be blocked pending branch health recovery`,
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ──────────────────────────────────────────────────────

export const asyncRunTrackerHandler= async (rawParams: Record<string, unknown>, ctx: ToolContext<SupabaseProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as AsyncRunTrackerParams;

  // Phase 1: parallel — c1 (CRITICAL) + c4/c5/c6 (enrichment/optional)
  const [r1, r4, r5, r6] = await Promise.allSettled([
    fetchActionRuns(ctx, params),
    fetchProject(ctx, params),
    fetchProjectHealth(ctx, params),
    params.branch_id ? fetchBranch(ctx, params.branch_id) : Promise.resolve(null),
  ]);

  if (r1.status === "rejected") throw r1.reason;
  const actionRuns = r1.value;

  // t1: resolve target run
  if (actionRuns.length === 0) throw noDataError("ActionRun", "project action list");
  const targetRunId = resolveTargetRunId(actionRuns, params.run_id);

  // Phase 2: c2 (sequential, depends on c1)
  const runDetail = await fetchActionRunDetail(ctx, { ref: params.ref, run_id: targetRunId });

  // Phase 3: c3 (sequential, depends on c2)
  const logs = await fetchActionRunLogs(ctx, { ref: params.ref, run_id: runDetail.id });

  // t2-t4: compute run state
  const elapsedSeconds = Math.floor((Date.now() - new Date(runDetail.created_at).getTime()) / 1000);
  const stall = computeStallAnalysis(logs);
  const computedState = deriveComputedState(runDetail.status, stall.stallDurationSeconds);

  // t5-t6: enrichment
  const project = r4.status === "fulfilled" ? r4.value : null;
  const healthServices = r5.status === "fulfilled" && Array.isArray(r5.value) ? r5.value : [];
  const branch = r6.status === "fulfilled" ? r6.value : null;
  const projectHealthDegraded = healthServices.some(s => s.status !== "HEALTHY");
  const degraded: string[] = [];
  if (r4.status === "rejected") degraded.push("Project");
  if (r5.status === "rejected") degraded.push("ProjectHealth");
  if (r6.status === "rejected" && params.branch_id) degraded.push("Branch");

  // Format output
  const budget = getTokenBudget("detailed", ctx.env);
  const maxResults = getMaxResults("detailed");
  const contextLine = `Project ${params.ref} | Run ${runDetail.id} | State: ${computedState} | Elapsed: ${elapsedSeconds}s | Logs: ${stall.logCount} entries`;
  const content = [
    contextLine,
    buildRunStatusSection(runDetail, computedState, elapsedSeconds, stall),
    buildStallAnalysisSection(stall),
    buildProjectHealthSection(healthServices, maxResults),
    buildBranchHealthSection(branch),
    buildEvidenceSection(runDetail, computedState, elapsedSeconds, stall, project, projectHealthDegraded, branch),
  ].join("\n\n");

  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  const hints = buildHints(
    runDetail.id,
    computedState,
    stall.stallDurationSeconds,
    stall.failurePointExcerpt,
    projectHealthDegraded,
    params.ref,
    branch,
    degraded,
  );

  return { content: trimmed, hints, pagination };
};

void AsyncRunTrackerInput;
