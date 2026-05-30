import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { RelatedIncidentAuditInput } from "./schema.js";
import type {
  RelatedIncidentAuditParams,
  RelatedIncidentCandidate,
  LogEntry,
  EnrichedCandidate,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/pagerduty-output.js";
import { noDataError, validateRequiredString } from "../../adapter/pagerduty-errors.js";

// ─── Internal types ───────────────────────────────────────────────

interface PrimaryWindow {
  earliest: number | null;
  latest: number | null;
}

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchRelatedIncidents(
  ctx: ToolContext<PagerDutyClient>,
  params: RelatedIncidentAuditParams,
): Promise<RelatedIncidentCandidate[]> {
  const query: Record<string, string> = {};
  if (params.limit) query["limit"] = String(params.limit);
  const resp = await ctx.provider.get<{ related_incidents: RelatedIncidentCandidate[] }>(
    `/incidents/${params.incident_id}/related_incidents`,
    query,
  );
  return resp.related_incidents ?? [];
}

async function fetchPrimaryLogEntries(
  ctx: ToolContext<PagerDutyClient>,
  params: RelatedIncidentAuditParams,
): Promise<LogEntry[]> {
  const query: Record<string, string> = {};
  if (params.since) query["since"] = params.since;
  if (params.until) query["until"] = params.until;
  const resp = await ctx.provider.get<{ log_entries: LogEntry[] }>(
    `/incidents/${params.incident_id}/log_entries`,
    query,
  );
  return resp.log_entries ?? [];
}

async function fetchRelatedLogEntries(
  ctx: ToolContext<PagerDutyClient>,
  params: RelatedIncidentAuditParams,
  relatedIds: string[],
): Promise<LogEntry[]> {
  const query: Record<string, string> = { limit: "100" };
  if (params.since) query["since"] = params.since;
  if (params.until) query["until"] = params.until;
  query["incident.id"] = relatedIds.join(",");
  const resp = await ctx.provider.get<{ log_entries: LogEntry[] }>("/log_entries", query);
  return resp.log_entries ?? [];
}

// ─── Compute / Derive helpers ─────────────────────────────────────

function computePrimaryWindow(entries: LogEntry[]): PrimaryWindow {
  if (entries.length === 0) return { earliest: null, latest: null };
  const times = entries.map((e) => new Date(e.created_at).getTime());
  return { earliest: Math.min(...times), latest: Math.max(...times) };
}

function groupByIncidentId(entries: LogEntry[]): Map<string, LogEntry[]> {
  const map = new Map<string, LogEntry[]>();
  for (const entry of entries) {
    const id = entry.incident.id;
    const existing = map.get(id) ?? [];
    existing.push(entry);
    map.set(id, existing);
  }
  return map;
}

function buildEnrichedCandidates(
  candidates: RelatedIncidentCandidate[],
  logMap: Map<string, LogEntry[]>,
  window: PrimaryWindow,
): EnrichedCandidate[] {
  return candidates.map((candidate) => {
    const logs = logMap.get(candidate.incident.id) ?? [];
    const times = logs.map((e) => new Date(e.created_at).getTime());
    const earliestEvent = times.length > 0 ? Math.min(...times) : null;
    const latestEvent = times.length > 0 ? Math.max(...times) : null;

    let overlapSeconds = 0;
    if (window.earliest !== null && earliestEvent !== null && window.latest !== null && latestEvent !== null) {
      const overlapMs = Math.max(
        0,
        Math.min(window.latest, latestEvent) - Math.max(window.earliest, earliestEvent),
      );
      overlapSeconds = Math.floor(overlapMs / 1000);
    }

    const hasMlSignal = candidate.relationships.some((r) => r.type === "machine_learning_inferred");
    const mergeRecommendation: "MERGE_CANDIDATE" | "SEPARATE_TRACK" =
      overlapSeconds > 300 && hasMlSignal ? "MERGE_CANDIDATE" : "SEPARATE_TRACK";

    return {
      ...candidate,
      log_entries: logs,
      earliest_event: earliestEvent,
      latest_event: latestEvent,
      overlap_seconds: overlapSeconds,
      has_ml_signal: hasMlSignal,
      merge_recommendation: mergeRecommendation,
    };
  });
}

// ─── Handler ──────────────────────────────────────────────────────

export const relatedIncidentAuditHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<PagerDutyClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as RelatedIncidentAuditParams;
  validateRequiredString(params.incident_id, "incident_id");

  // Step 1: Fetch c1 (CRITICAL — sequential; c2 and c3 depend on or follow it)
  const relatedIncidents = await fetchRelatedIncidents(ctx, params);

  // Step 1b: Fetch c2 + c3 in parallel (Promise.allSettled)
  const relatedIds = relatedIncidents.map((c) => c.incident.id);
  const [r2, r3] = await Promise.allSettled([
    fetchPrimaryLogEntries(ctx, params),
    relatedIds.length > 0
      ? fetchRelatedLogEntries(ctx, params, relatedIds)
      : Promise.resolve([] as LogEntry[]),
  ]);

  // c2 is CRITICAL — raise on failure
  if (r2.status === "rejected") throw r2.reason;

  const primaryLogEntries = r2.value;
  const relatedLogEntries = r3.status === "fulfilled" ? r3.value : [];
  const degraded: string[] = [];
  if (r3.status === "rejected") degraded.push("RelatedLogEntries");

  // Step 2: Transform (t1–t7)
  const primaryWindow = computePrimaryWindow(primaryLogEntries);
  const logEntriesByIncidentId = groupByIncidentId(relatedLogEntries);
  const enrichedCandidates = buildEnrichedCandidates(relatedIncidents, logEntriesByIncidentId, primaryWindow);

  const sortedCandidates = [...enrichedCandidates].sort((a, b) => {
    const overlapDiff = b.overlap_seconds - a.overlap_seconds;
    if (overlapDiff !== 0) return overlapDiff;
    return a.incident.created_at.localeCompare(b.incident.created_at);
  });

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = sortedCandidates.length;
  const shownCandidates = sortedCandidates.slice(0, maxResults);

  const contextLine = `Analyzing ${total} ML-suggested related incidents for incident ${params.incident_id}`;

  const candidateHeaders = ["Incident ID", "Title", "Status", "Service", "Overlap (s)", "ML Signal", "Recommendation"];
  const candidateRows: Record<string, string>[] = shownCandidates.map((c) => ({
    "Incident ID": c.incident.id,
    "Title": c.incident.title,
    "Status": c.incident.status,
    "Service": c.incident.service.summary,
    "Overlap (s)": String(c.overlap_seconds),
    "ML Signal": c.has_ml_signal ? "yes" : "no",
    "Recommendation": c.merge_recommendation,
  }));

  const logHeaders = ["Timestamp", "Type", "Summary"];
  const sortedPrimaryLogs = [...primaryLogEntries].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const logRows: Record<string, string>[] = sortedPrimaryLogs.map((e) => ({
    "Timestamp": e.created_at,
    "Type": e.type,
    "Summary": e.summary,
  }));

  const content = [
    contextLine,
    "",
    "## Related Incident Candidates",
    formatCSV(candidateHeaders, candidateRows),
    "",
    "## Primary Incident Log Activity",
    formatCSV(logHeaders, logRows),
  ].join("\n");

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, total, shownCandidates.length, 0,
  );

  // Step 4: Hints
  const mergeCount = sortedCandidates.filter((c) => c.merge_recommendation === "MERGE_CANDIDATE").length;
  const hints: string[] = [
    "Overlap seconds measures temporal co-occurrence of log entries between the primary incident and each candidate. Higher overlap indicates stronger operational coupling.",
    "Relationship type 'machine_learning_inferred' indicates the PagerDuty ML model identified the relationship. Both ML signal and log entry overlap are required for a MERGE_CANDIDATE recommendation.",
    "To merge incidents after review, use PUT /incidents/{id}/merge with the target incident IDs. Merging is irreversible.",
    "GET /log_entries supports 'since' and 'until' ISO 8601 UTC query params for time-range scoping. Narrowing the window reduces noise in the overlap calculation.",
  ];
  if (mergeCount > 0) {
    hints.push(`${mergeCount} candidate(s) recommended for merge based on log entry overlap > 5 minutes and ML signal. Review before merging to confirm same root cause.`);
  }
  if (sortedCandidates.length === 0) {
    hints.push("No ML-suggested related incidents found for this incident. The incident may be isolated or the ML model has insufficient data.");
  }
  if (sortedCandidates.length > 0 && sortedCandidates.every((c) => c.log_entries.length === 0)) {
    hints.push("No log entry data retrieved for related candidates. Overlap calculation unavailable; recommendations default to SEPARATE_TRACK. Check the time window parameters.");
  }
  if (sortedCandidates.some((c) => c.merge_recommendation === "MERGE_CANDIDATE" && c.overlap_seconds > 1800)) {
    hints.push("At least one candidate has > 30 minutes of log entry overlap. High likelihood of shared root cause — prioritize for immediate merge evaluation.");
  }
  if (total > maxResults) {
    hints.push(`Showing ${shownCandidates.length} of ${total} candidates. Use pagination for more.`);
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable.`);
  }

  return { content: trimmed, hints, pagination };
};

void RelatedIncidentAuditInput;
void noDataError;
