import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { ReplayEvidenceHarvestInput } from "./schema.js";
import type { ReplayEvidenceHarvestParams } from "./types.js";
import type {
  ProjectListItem,
  ReplayListItem,
  ReplayDetailResponse,
  EnrichedReplayDetail,
  IssueItem,
  CorrelationBundle,
  EscalationSummary,
} from "./types.js";
import {
  formatCSV,
  enforceTokenBudget,
  getTokenBudget,
  getMaxResults,
} from "../../adapter/sentry-output.js";
import { noDataError, validateRequiredString } from "../../adapter/sentry-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchProjects(
  ctx: ToolContext<SentryClient>,
  orgSlug: string,
): Promise<ProjectListItem[]> {
  return ctx.provider.get<ProjectListItem[]>(
    `/organizations/${orgSlug}/projects/`,
  );
}

async function fetchReplays(
  ctx: ToolContext<SentryClient>,
  orgSlug: string,
  projectId: string,
  params: ReplayEvidenceHarvestParams,
): Promise<ReplayListItem[]> {
  const qp: Record<string, string> = {
    project: projectId,
    per_page: String(params.limit ?? 5),
  };
  if (params.user_email) qp["query"] = `user.email:${params.user_email}`;
  if (params.environment) qp["environment"] = params.environment;
  if (params.start_time) qp["start"] = params.start_time;
  if (params.end_time) qp["end"] = params.end_time;
  const res = await ctx.provider.get<{ data: ReplayListItem[] }>(
    `/organizations/${orgSlug}/replays/`,
    qp,
  );
  return res.data ?? [];
}

async function fetchReplayDetail(
  ctx: ToolContext<SentryClient>,
  orgSlug: string,
  replayId: string,
): Promise<ReplayDetailResponse> {
  const res = await ctx.provider.get<{ data: ReplayDetailResponse }>(
    `/organizations/${orgSlug}/replays/${replayId}/`,
  );
  return res.data;
}

async function fetchIssues(
  ctx: ToolContext<SentryClient>,
  orgSlug: string,
  projectId: string,
  errorIds: string[],
): Promise<IssueItem[]> {
  const query = errorIds
    .slice(0, 10)
    .map((id) => `id:${id}`)
    .join(" OR ");
  return ctx.provider.get<IssueItem[]>(
    `/organizations/${orgSlug}/issues/`,
    { query, project: projectId },
  );
}

// ─── Compute / Derive helpers ─────────────────────────────────────

function enrichReplayDetail(raw: ReplayDetailResponse): EnrichedReplayDetail {
  const duration_min = Math.floor(raw.duration / 60);
  const duration_sec = raw.duration % 60;
  return {
    ...raw,
    browser_info: `${raw.browser.name} ${raw.browser.version} on ${raw.os.name} ${raw.os.version}`,
    device_info: `${raw.device.brand} ${raw.device.name} (${raw.device.model})`,
    duration_min,
    duration_sec,
    duration_formatted: `${duration_min}m ${duration_sec}s`,
  };
}

const PRIORITY_RANK: Record<string, number> = {
  fatal: 4,
  error: 3,
  warning: 2,
  info: 1,
};

function buildCorrelationBundle(
  replay: EnrichedReplayDetail,
  issues: IssueItem[],
): CorrelationBundle {
  const matched_issues = issues
    .filter((issue) => replay.errorIds.includes(String(issue.id)))
    .sort((a, b) => {
      const rankDiff = (PRIORITY_RANK[b.priority] ?? 0) - (PRIORITY_RANK[a.priority] ?? 0);
      if (rankDiff !== 0) return rankDiff;
      return parseInt(b.count, 10) - parseInt(a.count, 10);
    });
  const matched_ids = matched_issues.map((i) => i.id);
  return {
    replay,
    correlated_issues: matched_issues,
    error_count: replay.errorIds.length,
    matched_issue_count: matched_issues.length,
    unmatched_error_ids: replay.errorIds.filter((id) => !matched_ids.includes(id)),
  };
}

function computeEscalationSummary(bundle: CorrelationBundle): EscalationSummary {
  const has_fatal = bundle.correlated_issues.some((i) => i.priority === "fatal");
  const has_unresolved = bundle.correlated_issues.some((i) => i.status === "unresolved");
  const top_issue = bundle.correlated_issues[0] ?? null;
  const escalation_grade = has_fatal
    ? "P1"
    : bundle.correlated_issues.length > 0
      ? "P2"
      : "P3";
  return {
    escalation_grade,
    has_fatal,
    has_unresolved,
    top_issue,
    unmatched_error_ids: bundle.unmatched_error_ids,
    issue_resolution_rate:
      bundle.error_count > 0 ? bundle.matched_issue_count / bundle.error_count : null,
  };
}

// ─── Output builders ──────────────────────────────────────────────

function buildReplayOverview(detail: EnrichedReplayDetail): string {
  return [
    "## Replay Overview",
    `Replay ID: ${detail.replayId}`,
    `Started At: ${detail.startedAt}`,
    `Finished At: ${detail.finishedAt}`,
    `Duration: ${detail.duration_formatted}`,
    `Error Count: ${detail.errorIds.length}`,
    `Activity Score: ${detail.activity}`,
  ].join("\n");
}

function buildSessionContext(detail: EnrichedReplayDetail): string {
  return [
    "## Session Context",
    `User Email: ${detail.user.email}`,
    `Username: ${detail.user.username}`,
    `IP Address: ${detail.user.ip}`,
    `Platform: ${detail.platform}`,
    `Browser: ${detail.browser_info}`,
    `Device: ${detail.device_info}`,
  ].join("\n");
}

function buildPageSequence(urls: string[]): string {
  const lines = ["## Page Sequence"];
  if (urls.length === 0) {
    lines.push("No URLs captured in this session.");
  } else {
    urls.forEach((url, i) => lines.push(`${i + 1}. ${url}`));
  }
  return lines.join("\n");
}

function buildLinkedIssues(issues: IssueItem[], maxResults: number): string {
  if (issues.length === 0) {
    return "## Linked Issues\nNo linked issues found for this replay.";
  }
  const headers = [
    "Issue ID",
    "Title",
    "Priority",
    "Status",
    "Event Count",
    "First Seen",
    "Last Seen",
  ];
  const shown = issues.slice(0, maxResults);
  const rows: Record<string, string>[] = shown.map((issue) => ({
    "Issue ID": issue.id,
    "Title": issue.title,
    "Priority": issue.priority,
    "Status": issue.status,
    "Event Count": issue.count,
    "First Seen": issue.firstSeen,
    "Last Seen": issue.lastSeen,
  }));
  return `## Linked Issues\n${formatCSV(headers, rows)}`;
}

function buildEscalationAssessment(summary: EscalationSummary): string {
  const rate =
    summary.issue_resolution_rate !== null
      ? `${Math.round(summary.issue_resolution_rate * 100)}%`
      : "N/A";
  const unmatched =
    summary.unmatched_error_ids.length > 0
      ? summary.unmatched_error_ids.join(", ")
      : "None";
  return [
    "## Escalation Assessment",
    `Grade: ${summary.escalation_grade}`,
    `Has Fatal: ${summary.has_fatal}`,
    `Has Unresolved: ${summary.has_unresolved}`,
    `Top Issue: ${summary.top_issue?.title ?? "None"}`,
    `Issue Resolution Rate: ${rate}`,
    `Unmatched Error IDs: ${unmatched}`,
  ].join("\n");
}

function buildHints(
  replayDetail: EnrichedReplayDetail,
  bundle: CorrelationBundle,
  summary: EscalationSummary,
  degraded: string[],
): string[] {
  const hints: string[] = [
    "Replay duration is measured in seconds; this tool displays it as minutes and seconds (e.g., '5m 30s')",
    "errorIds in a replay response are Sentry error identifiers linked to Issue groups captured during that session",
    "Replay LIST is searchable by: user.email, url, os.name, browser.name, duration (in seconds), environment",
    "Provide replay_id directly to skip the list search step and retrieve a specific session immediately",
    "Use start_time and end_time (ISO 8601) to narrow the replay search window when the customer reports an approximate time",
  ];
  if (replayDetail.errorIds.length === 0) {
    hints.push(
      "This replay has no linked errors — the session captured a clean user flow with no exceptions thrown",
    );
  }
  if (summary.escalation_grade === "P1") {
    hints.push(
      "Fatal-priority issue detected in this replay — escalation bundle qualifies for P1 treatment",
    );
  }
  if (summary.unmatched_error_ids.length > 0) {
    hints.push(
      `${summary.unmatched_error_ids.length} error ID(s) from the replay did not resolve to a known Issue — they may belong to a different project or have been resolved and deleted`,
    );
  }
  if (replayDetail.duration > 300) {
    hints.push(
      `Replay is ${replayDetail.duration_min} minutes long — consider filtering playback to the timestamp window where errors occurred to reduce reproduction time`,
    );
  }
  if (bundle.matched_issue_count === 0 && bundle.error_count > 0) {
    hints.push(
      `Replay contains ${bundle.error_count} error ID(s) but none matched known Issues — issues may have been resolved, merged, or belong to a different organization scope`,
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ──────────────────────────────────────────────────────

export const replayEvidenceHarvestHandler = async (
  rawParams: ReplayEvidenceHarvestParams,
  ctx: ToolContext<SentryClient>,
): Promise<ToolResult & { pagination?: unknown }> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "organization_slug");
  validateRequiredString(p, "project_slug");
  const params = rawParams as unknown as ReplayEvidenceHarvestParams;

  // Step 1: c1 — fetch projects, find matched project (t1)
  const projects = await fetchProjects(ctx, params.organization_slug);
  const matchedProject = projects.find((p) => p.slug === params.project_slug);
  if (!matchedProject) {
    throw noDataError(
      "Project",
      `${params.project_slug} in organization ${params.organization_slug}`,
    );
  }
  const projectId = matchedProject.id;

  // Step 2: c2 — fetch replays (skip if replay_id provided), apply t2
  let targetReplayId: string;
  if (params.replay_id) {
    targetReplayId = params.replay_id;
  } else {
    const replays = await fetchReplays(ctx, params.organization_slug, projectId, params);
    const sortedReplays = replays
      .filter((r) => r.duration !== 0)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
    if (sortedReplays.length === 0) {
      const filters: string[] = [];
      if (params.user_email) filters.push(`user_email=${params.user_email}`);
      if (params.environment) filters.push(`environment=${params.environment}`);
      if (params.start_time) filters.push(`start_time=${params.start_time}`);
      if (params.end_time) filters.push(`end_time=${params.end_time}`);
      const filterDesc = filters.length > 0 ? ` with filters: ${filters.join(", ")}` : "";
      return {
        content: [
          `Replay evidence harvest for project "${params.project_slug}" in organization "${params.organization_slug}"`,
          "",
          `Status: 0 replays found${filterDesc}`,
          "",
          "No session replays are available for the specified criteria.",
          "",
          "Possible reasons:",
          "- No user sessions have been recorded yet",
          "- Session Replay SDK is not installed or configured in this project",
          "- The time window or filters excluded all available replays",
          "- Replay quota may be exhausted (free plan: 50 replays/month)",
          "",
          "To start capturing replays:",
          "1. Install @sentry/replay in your frontend project",
          "2. Add the Replay integration to your Sentry.init() configuration",
          "3. Deploy and wait for user sessions to be captured",
          "",
          "Learn more: https://docs.sentry.io/product/session-replay/",
        ].join("\n"),
        hints: [
          "Session Replay requires the @sentry/replay SDK integration in your frontend project",
          "Free plan includes 50 replays per month; paid plans include more",
          "Replays are only captured for browser-based projects (JavaScript, React, Vue, Angular, etc.)",
          "Try broadening the time window or removing filters to check if any replays exist",
          "Use the Sentry web UI at Settings > Projects > [project] > Session Replay to verify the feature is enabled",
        ],
      };
    }
    targetReplayId = sortedReplays[0]!.id;
  }

  // Step 3: c3 — fetch replay detail, apply t3
  const rawDetail = await fetchReplayDetail(ctx, params.organization_slug, targetReplayId);
  const replayDetail = enrichReplayDetail(rawDetail);

  // Step 4: c4 — fetch issues (ENRICHMENT, degrade gracefully on failure)
  let correlatedIssues: IssueItem[] = [];
  const degraded: string[] = [];
  if (replayDetail.errorIds.length > 0) {
    try {
      correlatedIssues = await fetchIssues(
        ctx,
        params.organization_slug,
        projectId,
        replayDetail.errorIds,
      );
    } catch {
      degraded.push("Issue");
    }
  }

  // t4: build correlation bundle; t5: compute escalation summary
  const bundle = buildCorrelationBundle(replayDetail, correlatedIssues);
  const summary = computeEscalationSummary(bundle);

  // Step 5: format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const contextLine =
    `Replay ${replayDetail.replayId} · user: ${replayDetail.user.email} · ` +
    `${replayDetail.duration_formatted} · ${bundle.error_count} error(s) · Grade: ${summary.escalation_grade}`;
  const content = [
    contextLine,
    "",
    buildReplayOverview(replayDetail),
    "",
    buildSessionContext(replayDetail),
    "",
    buildPageSequence(replayDetail.urls),
    "",
    buildLinkedIssues(bundle.correlated_issues, maxResults),
    "",
    buildEscalationAssessment(summary),
  ].join("\n");

  const total = bundle.correlated_issues.length;
  const { content: trimmed, pagination } = enforceTokenBudget(
    content,
    budget,
    total,
    Math.min(total, maxResults),
    0,
  );

  // Step 6: hints
  const hints = buildHints(replayDetail, bundle, summary, degraded);

  return { content: trimmed, hints, pagination };
};

void ReplayEvidenceHarvestInput;
