// ─── Imports ─────────────────────────────────────────────────────

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { IssueTriageAndForensicsInput } from "./schema.js";
import type {
  IssueTriageAndForensicsParams,
  IssueListItem,
  IssueDetailResponse,
  EventListItem,
  IssueDetail,
  ForensicsData,
  StackFrame,
  Breadcrumb,
} from "./types.js";
import { formatCSV } from "../../adapter/sentry-output.js";
import {
  enforceTokenBudget,
  getTokenBudget,
  getMaxResults,
} from "../../adapter/sentry-output.js";
import { noDataError, validateRequiredString } from "../../adapter/sentry-errors.js";
import { injectVerdict, renderVerdict, withSkill } from "@hugr-datadog/shared/incident/protocol";
import { buildIssueVerdict, extractEvidence, type JoinableEvent } from "./verdict.js";
import { buildSkill } from "./skill.js";

// ─── Fetch helpers ───────────────────────────────────────────────

interface ProjectInfo { id: string; slug: string; name: string }

/**
 * Resolve a project slug to its numeric ID.
 * Sentry's /organizations/{org}/issues/ endpoint requires numeric project IDs,
 * not slugs. If the value is already numeric, returns it unchanged.
 */
async function resolveProjectId(
  ctx: ToolContext<SentryClient>,
  orgSlug: string,
  projectValue: string,
): Promise<string | null> {
  // If it looks numeric already, use as-is
  if (/^\d+$/.test(projectValue)) return projectValue;
  // Otherwise, resolve slug to ID via projects list
  try {
    const projects = await ctx.provider.get<ProjectInfo[]>(
      `/organizations/${orgSlug}/projects/`,
      {},
    );
    const match = projects.find((p) => p.slug === projectValue);
    return match?.id ?? null;
  } catch {
    return null;
  }
}

async function fetchIssues(
  ctx: ToolContext<SentryClient>,
  params: IssueTriageAndForensicsParams,
  resolvedProjectId: string | null,
): Promise<IssueListItem[]> {
  const q: Record<string, string> = {};
  if (params.query) q["query"] = params.query;
  if (resolvedProjectId) q["project"] = resolvedProjectId;
  if (params.environment) q["environment"] = params.environment;
  q["limit"] = String(params.limit ?? 5);
  return ctx.provider.get<IssueListItem[]>(
    `/organizations/${params.organization_slug}/issues/`,
    q,
  );
}

async function fetchIssueDetail(
  ctx: ToolContext<SentryClient>,
  orgSlug: string,
  issueId: string,
): Promise<IssueDetailResponse> {
  return ctx.provider.get<IssueDetailResponse>(
    `/organizations/${orgSlug}/issues/${issueId}/`,
  );
}

async function fetchIssueEvents(
  ctx: ToolContext<SentryClient>,
  orgSlug: string,
  issueId: string,
): Promise<EventListItem[]> {
  return ctx.provider.get<EventListItem[]>(
    `/organizations/${orgSlug}/issues/${issueId}/events/`,
  );
}

interface RawEventDetail {
  id: string;
  eventID: string;
  timestamp: string;
  platform: string;
  type: string;
  exception?: {
    values?: Array<{
      type?: string;
      value?: string;
      stacktrace?: {
        frames?: Array<{
          filename: string;
          function: string;
          lineno: number;
          vars: Record<string, unknown> | null;
          inApp: boolean;
        }>;
      };
    }>;
  };
  breadcrumbs?: {
    values?: Array<{
      timestamp: string;
      type: string;
      category: string;
      message: string;
      level: string;
    }>;
  };
  request?: { url: string; method: string; headers?: Array<[string, string]> | null } | null;
  user?: { id: string; email?: string } | null;
  tags?: Array<{ key: string; value: string }>;
  contexts?: { trace?: { trace_id?: string } };
}

async function fetchEventDetail(
  ctx: ToolContext<SentryClient>,
  orgSlug: string,
  projectSlug: string,
  eventId: string,
): Promise<RawEventDetail> {
  return ctx.provider.get<RawEventDetail>(
    `/projects/${orgSlug}/${projectSlug}/events/${eventId}/`,
  );
}

// ─── Derive helpers ──────────────────────────────────────────────

function deriveAssignee(
  assignee: { name?: string; email?: string } | null,
): string {
  if (!assignee) return "Unassigned";
  return assignee.name ?? assignee.email ?? "Unassigned";
}

function extractIssueDetail(raw: IssueDetailResponse): IssueDetail {
  return {
    id: raw.id,
    title: raw.title,
    status: raw.status,
    priority: raw.priority,
    firstSeen: raw.firstSeen,
    lastSeen: raw.lastSeen,
    count: raw.count,
    culprit: raw.culprit ?? "unknown",
    assignee: deriveAssignee(raw.assignee),
    project: raw.project,
    firstRelease: raw.firstRelease?.version ?? null,
    lastRelease: raw.lastRelease?.version ?? null,
    tags: (raw.tags ?? [])
      .slice(0, 10)
      .map((t) => ({ key: t.key, value: t.topValues?.[0]?.value ?? "?" })),
  };
}

function extractForensics(raw: RawEventDetail): ForensicsData {
  const exValue = raw.exception?.values?.[0];
  const allFrames = exValue?.stacktrace?.frames ?? [];
  const frames: StackFrame[] = allFrames
    .filter((f) => f.inApp === true)
    .slice(-10)
    .map((f) => ({
      filename: f.filename,
      function: f.function,
      lineno: f.lineno,
      vars: f.vars ?? null,
    }));

  const breadcrumbs: Breadcrumb[] = (raw.breadcrumbs?.values ?? [])
    .slice(-10)
    .map((b) => ({
      timestamp: b.timestamp,
      category: b.category,
      message: b.message,
      level: b.level,
    }));

  return {
    eventID: raw.eventID,
    timestamp: raw.timestamp,
    exception_type: exValue?.type ?? null,
    exception_value: exValue?.value ?? null,
    frames,
    breadcrumbs,
    request: raw.request ? { url: raw.request.url, method: raw.request.method } : null,
    user: raw.user ? { id: raw.user.id, email: raw.user.email ?? null } : null,
  };
}

// ─── Format helpers ──────────────────────────────────────────────

function formatIssueTriageTable(issueList: IssueListItem[]): string {
  const headers = ["ID", "Title", "Priority", "Status", "Count", "Last Seen", "Assignee"];
  const rows: Record<string, string>[] = issueList.map((i) => ({
    "ID": i.id,
    "Title": i.title,
    "Priority": i.priority,
    "Status": i.status,
    "Count": i.count,
    "Last Seen": i.lastSeen,
    "Assignee": deriveAssignee(i.assignee),
  }));
  return `## Issue Triage List\n\n${formatCSV(headers, rows)}`;
}

function formatIssueDetailKV(d: IssueDetail): string {
  const lines = [
    `ID: ${d.id}`,
    `Title: ${d.title}`,
    `Status: ${d.status}`,
    `Priority: ${d.priority}`,
    `Culprit: ${d.culprit}`,
    `Assignee: ${d.assignee}`,
    `First Seen: ${d.firstSeen}`,
    `Last Seen: ${d.lastSeen}`,
    `Event Count: ${d.count}`,
    `Project: ${d.project.name} (${d.project.slug})`,
    `First Release: ${d.firstRelease ?? "N/A"}`,
    `Last Release: ${d.lastRelease ?? "N/A"}`,
  ];
  if (d.tags.length > 0) {
    lines.push(`Tags: ${d.tags.map((t) => `${t.key}=${t.value}`).join(", ")}`);
  }
  return `## Issue Detail\n\n${lines.join("\n")}`;
}

function formatRecentEventsTable(events: EventListItem[]): string {
  const headers = ["Event ID", "Timestamp", "Platform", "Type"];
  const rows: Record<string, string>[] = events.map((e) => ({
    "Event ID": e.eventID,
    "Timestamp": e.timestamp,
    "Platform": e.platform,
    "Type": e.type,
  }));
  return `## Recent Events\n\n${formatCSV(headers, rows)}`;
}

function formatStackTrace(forensics: ForensicsData): string {
  const lines: string[] = [];
  if (forensics.exception_type) {
    lines.push(`Exception: ${forensics.exception_type}: ${forensics.exception_value ?? ""}`);
  }
  lines.push("");
  if (forensics.frames.length === 0) {
    lines.push("(no in-app frames)");
  } else {
    for (const f of forensics.frames) {
      lines.push(`  at ${f.function} (${f.filename}:${f.lineno})`);
    }
  }
  return `## Stack Trace (In-App Frames)\n\n${lines.join("\n")}`;
}

function formatLocalVarsAndRequest(forensics: ForensicsData): string {
  const lines: string[] = [];

  const framesWithVars = forensics.frames.filter((f) => f.vars !== null);
  if (framesWithVars.length > 0) {
    lines.push("Local Variables:");
    for (const f of framesWithVars) {
      lines.push(`  ${f.function} @ ${f.filename}:${f.lineno}`);
      for (const [k, v] of Object.entries(f.vars ?? {})) {
        lines.push(`    ${k}: ${String(v)}`);
      }
    }
  }

  if (forensics.request) {
    lines.push(`Request: ${forensics.request.method} ${forensics.request.url}`);
  }
  if (forensics.user) {
    lines.push(`User: ${forensics.user.id}${forensics.user.email ? ` (${forensics.user.email})` : ""}`);
  }

  if (forensics.breadcrumbs.length > 0) {
    lines.push("Recent Breadcrumbs:");
    for (const b of forensics.breadcrumbs) {
      lines.push(`  [${b.level}] ${b.timestamp} ${b.category}: ${b.message}`);
    }
  }

  return `## Local Variables & Request Context\n\n${lines.join("\n")}`;
}

// ─── Handler ─────────────────────────────────────────────────────

export const issueTriageAndForensicsHandler = async (
  rawParams: IssueTriageAndForensicsParams,
  ctx: ToolContext<SentryClient>,
): Promise<ToolResult & { pagination?: unknown }> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "organization_slug");
  const params = rawParams as unknown as IssueTriageAndForensicsParams;

  // ── Step 0: Resolve project slug to numeric ID (if provided) ──
  let resolvedProjectId: string | null = null;
  if (params.project) {
    resolvedProjectId = await resolveProjectId(ctx, params.organization_slug, params.project);
  }

  // ── Step 1: Fetch data (sequential — each call depends on prior) ──

  // t1: ADAPTIVE — if issue_id provided, skip c1
  let issueList: IssueListItem[] = [];
  let targetIssueId: string;

  if (params.issue_id) {
    targetIssueId = params.issue_id;
  } else {
    const c1Response = await fetchIssues(ctx, params, resolvedProjectId);
    const filtered = (c1Response ?? [])
      .filter((i) => i.status === "unresolved")
      .sort((a, b) => parseInt(b.count, 10) - parseInt(a.count, 10))
      .slice(0, params.limit ?? 5);
    issueList = filtered;
    if (issueList.length === 0) {
      throw noDataError("Issue", "search query");
    }
    targetIssueId = issueList[0]!.id;
  }

  // c2: CRITICAL — fetch issue detail
  const c2Response = await fetchIssueDetail(ctx, params.organization_slug, targetIssueId);
  const issueDetail = extractIssueDetail(c2Response);

  // c3: ENRICHMENT — fetch events (degrade gracefully on failure)
  let eventList: EventListItem[] = [];
  let c3Failed = false;
  try {
    const c3Response = await fetchIssueEvents(ctx, params.organization_slug, targetIssueId);
    eventList = (c3Response ?? []).slice(0, 5).map((e) => ({
      id: e.id,
      eventID: e.eventID,
      timestamp: e.timestamp,
      platform: e.platform,
      type: e.type,
    }));
  } catch {
    c3Failed = true;
  }

  // c4: ENRICHMENT — fetch event detail for forensics (only if events exist and project slug available)
  let forensics: ForensicsData | null = null;
  let rawEvent: JoinableEvent | null = null;
  if (!c3Failed && eventList.length > 0 && c2Response.project?.slug) {
    try {
      const firstEventId = eventList[0]!.id;
      const c4Response = await fetchEventDetail(
        ctx,
        params.organization_slug,
        c2Response.project.slug,
        firstEventId,
      );
      forensics = extractForensics(c4Response);
      rawEvent = c4Response;
    } catch {
      // degrade gracefully — forensics remains null
    }
  }

  // ── Step 2: Format output ────────────────────────────────────────

  const budget = getTokenBudget("detailed", ctx.env);
  const maxResults = getMaxResults("detailed");
  const sections: string[] = [];

  if (issueList.length > 0) {
    sections.push(formatIssueTriageTable(issueList.slice(0, maxResults)));
  }

  sections.push(formatIssueDetailKV(issueDetail));

  if (eventList.length > 0) {
    sections.push(formatRecentEventsTable(eventList));
  }

  if (forensics !== null) {
    sections.push(formatStackTrace(forensics));
    sections.push(formatLocalVarsAndRequest(forensics));
  }

  const latestEventTimestamp = eventList[0]?.timestamp ?? "N/A";
  const contextLine = `Issue ${targetIssueId} in ${params.organization_slug} | ${eventList.length} recent events | Latest event: ${latestEventTimestamp}`;
  const content = `${contextLine}\n\n${sections.join("\n\n")}`;

  const total = issueList.length > 0 ? issueList.length : 1;
  const shown = issueList.length > 0 ? Math.min(issueList.length, maxResults) : 1;
  const { content: trimmed, pagination } = enforceTokenBudget(
    content,
    budget,
    total,
    shown,
    0,
  );

  // ── Step 3: Hints ─────────────────────────────────────────────────

  const hints: string[] = [
    "Issue priority values: critical, high, medium, low",
    "Issue status values: unresolved, resolved, ignored, reprocessing",
    "Stack trace frames are filtered to inApp=true only; frames with vars=null means local variables were not captured for that frame",
    "Issue count field is returned as a string by the API and must be parsed to integer before numeric sorting or comparison",
  ];

  if (forensics === null && eventList.length > 0) {
    hints.push(
      "Full event details unavailable — showing issue summary and event list only. The event may have expired from Sentry's retention window.",
    );
  }
  if (eventList.length === 0) {
    hints.push(
      "No events found for this issue. The issue may have been resolved or events may have been deleted.",
    );
  }
  if (issueDetail.assignee === "Unassigned") {
    hints.push("Issue is unassigned. Assign an owner to track resolution accountability.");
  }
  if (forensics !== null && forensics.frames.length === 0) {
    hints.push(
      "No in-app stack frames found. All frames are third-party or system frames. Verify that source maps are uploaded for this release and that inApp frame detection is configured in the Sentry SDK.",
    );
  }
  if (issueList.length >= (params.limit ?? 5)) {
    hints.push(
      `${params.limit ?? 5} issues returned — result may be truncated. Narrow the search with a more specific query or project filter.`,
    );
  }

  // ── Step 4: Incident protocol — onset, cross-system join, memory, impact, skill ──
  const nowMs = ctx.clock?.now() ?? Date.now();
  const evidence = extractEvidence(params.organization_slug, c2Response, eventList, rawEvent, nowMs);
  const verdict = await buildIssueVerdict(ctx, evidence, params.correlate);
  return withSkill(
    { content: injectVerdict(trimmed, renderVerdict(verdict.verdict)), hints: [verdict.verdict.decision, ...hints], pagination },
    buildSkill(verdict),
  );
};

void IssueTriageAndForensicsInput;
