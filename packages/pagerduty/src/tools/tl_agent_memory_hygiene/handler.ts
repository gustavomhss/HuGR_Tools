import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { AgentMemoryHygieneInput } from "./schema.js";
import type {
  AgentMemoryHygieneParams,
  SreMemoriesResponse,
  IncidentsResponse,
  IncidentDetailResponse,
  IncidentDetail,
  RawMemory,
  ResolvedIncident,
  ClassifiedMemory,
  MemorySummary,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/pagerduty-output.js";
import { noDataError, validateRequiredString } from "../../adapter/pagerduty-errors.js";

// ─── Helpers ──────────────────────────────────────────────────────

function resolveTimestamp(value: string): string {
  const match = /^(\d+)d$/.exec(value);
  if (match) {
    const days = parseInt(match[1] ?? "30", 10);
    return new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  }
  return value;
}

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchMemories(
  ctx: ToolContext<PagerDutyClient>,
  params: { limit: number },
): Promise<SreMemoriesResponse> {
  return ctx.provider.get<SreMemoriesResponse>("/sre_agent/memories", {
    limit: String(params.limit),
  });
}

async function fetchIncidents(
  ctx: ToolContext<PagerDutyClient>,
  params: { since: string; until?: string },
): Promise<IncidentsResponse> {
  const queryParams: Record<string, string> = {
    "statuses[]": "resolved",
    limit: "100",
    since: resolveTimestamp(params.since),
  };
  if (params.until) queryParams["until"] = params.until;
  return ctx.provider.get<IncidentsResponse>("/incidents", queryParams);
}

async function fetchIncident(
  ctx: ToolContext<PagerDutyClient>,
  incidentId: string,
): Promise<IncidentDetailResponse> {
  return ctx.provider.get<IncidentDetailResponse>(`/incidents/${incidentId}`, {});
}

// ─── Extract helpers ──────────────────────────────────────────────

function extractMemories(response: SreMemoriesResponse): RawMemory[] {
  return (response.memories ?? []).map((entry) => ({
    id: entry.id ?? "",
    title: entry.title ?? "",
    content: entry.content ?? "",
    created_at: entry.created_at ?? "",
    updated_at: entry.updated_at ?? "",
    age_days: Math.floor(
      (Date.now() - new Date(entry.updated_at ?? "").getTime()) / 86400000,
    ),
  }));
}

function extractIncidents(response: IncidentsResponse): ResolvedIncident[] {
  return (response.incidents ?? [])
    .filter((inc) => inc.status === "resolved")
    .map((inc) => ({
      id: inc.id,
      title: inc.title,
      service_id: inc.service?.id ?? null,
      service_name: inc.service?.name ?? null,
      created_at: inc.created_at,
      resolved_at: inc.resolved_at ?? null,
      title_tokens: inc.title.toLowerCase().split(/\W+/).filter((t) => t.length > 3),
    }));
}

// ─── Classify helpers ─────────────────────────────────────────────

function classifyForAudit(
  memories: RawMemory[],
  incidents: ResolvedIncident[],
): ClassifiedMemory[] {
  return memories.map((mem) => {
    const memoryTokens = mem.content.toLowerCase().split(/\W+/).filter((t) => t.length > 3);
    const incidentMatchCount = incidents.filter((inc) =>
      memoryTokens.some((tok) => inc.title_tokens.includes(tok)),
    ).length;
    const classification = incidentMatchCount === 0 ? "STALE" : "ACTIVE";
    return {
      id: mem.id,
      title: mem.title,
      age_days: mem.age_days,
      incident_match_count: incidentMatchCount,
      classification,
      recommended_action: classification === "STALE" ? "REVIEW_AND_ARCHIVE" : "RETAIN",
      correction_needed: false,
      relevance_score: null,
    };
  });
}

function classifyForPostIncident(
  memories: RawMemory[],
  incidentDetail: IncidentDetail | null,
): ClassifiedMemory[] {
  if (!incidentDetail) {
    return memories.map((mem) => ({
      id: mem.id,
      title: mem.title,
      age_days: mem.age_days,
      incident_match_count: 0,
      classification: "UNSCORED",
      recommended_action: "",
      correction_needed: false,
      relevance_score: null,
    }));
  }
  const incidentText = [incidentDetail.title, incidentDetail.body?.details]
    .filter(Boolean)
    .join(" ");
  const incidentTokens = incidentText.toLowerCase().split(/\W+/).filter((t) => t.length > 3);
  return memories.map((mem) => {
    const memoryTokens = mem.content.toLowerCase().split(/\W+/).filter((t) => t.length > 3);
    const overlap = memoryTokens.filter((t) => incidentTokens.includes(t)).length;
    const relevanceScore = incidentTokens.length > 0 ? overlap / incidentTokens.length : 0;
    const classification = relevanceScore > 0 ? "RELEVANT" : "IRRELEVANT";
    const correctionNeeded =
      relevanceScore > 0 && new Date(mem.updated_at) < new Date(incidentDetail.created_at);
    return {
      id: mem.id,
      title: mem.title,
      age_days: mem.age_days,
      incident_match_count: 0,
      classification,
      recommended_action: "",
      correction_needed: correctionNeeded,
      relevance_score: relevanceScore,
    };
  });
}

// ─── Sort / Aggregate ─────────────────────────────────────────────

function sortMemories(memories: ClassifiedMemory[], mode: string): ClassifiedMemory[] {
  return [...memories].sort((a, b) => {
    if (mode === "MEMORY_QUALITY_AUDIT") {
      if (a.incident_match_count !== b.incident_match_count) {
        return a.incident_match_count - b.incident_match_count;
      }
      return b.age_days - a.age_days;
    }
    const aScore = a.relevance_score ?? -1;
    const bScore = b.relevance_score ?? -1;
    if (aScore !== bScore) return bScore - aScore;
    return a.age_days - b.age_days;
  });
}

function buildSummary(sorted: ClassifiedMemory[], incidents: ResolvedIncident[]): MemorySummary {
  return {
    total_memories: sorted.length,
    stale_count: sorted.filter((m) => m.classification === "STALE").length,
    active_count: sorted.filter((m) => m.classification === "ACTIVE").length,
    relevant_count: sorted.filter((m) => m.classification === "RELEVANT").length,
    irrelevant_count: sorted.filter((m) => m.classification === "IRRELEVANT").length,
    unscored_count: sorted.filter((m) => m.classification === "UNSCORED").length,
    correction_needed_count: sorted.filter((m) => m.correction_needed === true).length,
    incident_count: incidents.length,
  };
}

// ─── Format helpers ───────────────────────────────────────────────

function formatSummaryKV(summary: MemorySummary, mode: string, since: string): string {
  const lines = [
    `Mode: ${mode}`,
    `Total Memories: ${summary.total_memories}`,
    `Incident Count: ${summary.incident_count}`,
    `Since: ${since}`,
  ];
  if (mode === "MEMORY_QUALITY_AUDIT") {
    lines.push(`Stale: ${summary.stale_count}`, `Active: ${summary.active_count}`);
  } else {
    lines.push(
      `Relevant: ${summary.relevant_count}`,
      `Irrelevant: ${summary.irrelevant_count}`,
      `Unscored: ${summary.unscored_count}`,
      `Correction Needed: ${summary.correction_needed_count}`,
    );
  }
  return lines.join("\n");
}

function formatAuditTables(sorted: ClassifiedMemory[], maxResults: number): string {
  const stale = sorted.filter((m) => m.classification === "STALE").slice(0, maxResults);
  const active = sorted.filter((m) => m.classification === "ACTIVE").slice(0, maxResults);
  const staleHeaders = ["Memory ID", "Title", "Age (days)", "Incident Matches", "Recommended Action"];
  const staleRows: Record<string, string>[] = stale.map((m) => ({
    "Memory ID": m.id,
    "Title": m.title,
    "Age (days)": String(m.age_days),
    "Incident Matches": String(m.incident_match_count),
    "Recommended Action": m.recommended_action,
  }));
  const activeHeaders = ["Memory ID", "Title", "Age (days)", "Incident Matches", "Recommended Action"];
  const activeRows: Record<string, string>[] = active.map((m) => ({
    "Memory ID": m.id,
    "Title": m.title,
    "Age (days)": String(m.age_days),
    "Incident Matches": String(m.incident_match_count),
    "Recommended Action": m.recommended_action,
  }));
  return [
    "## Stale Memories (MEMORY_QUALITY_AUDIT mode)",
    formatCSV(staleHeaders, staleRows),
    "",
    "## Active Memories (MEMORY_QUALITY_AUDIT mode)",
    formatCSV(activeHeaders, activeRows),
  ].join("\n");
}

function formatPostIncidentTable(sorted: ClassifiedMemory[], maxResults: number): string {
  const shown = sorted.slice(0, maxResults);
  const headers = ["Memory ID", "Title", "Relevance Score", "Classification", "Correction Needed"];
  const rows: Record<string, string>[] = shown.map((m) => ({
    "Memory ID": m.id,
    "Title": m.title,
    "Relevance Score": m.relevance_score !== null ? m.relevance_score.toFixed(4) : "N/A",
    "Classification": m.classification,
    "Correction Needed": String(m.correction_needed),
  }));
  return [
    "## Incident Memory Analysis (POST_INCIDENT_MEMORY_CORRECTION mode)",
    formatCSV(headers, rows),
  ].join("\n");
}

// ─── Handler ──────────────────────────────────────────────────────

export const agentMemoryHygieneHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<PagerDutyClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as AgentMemoryHygieneParams;
  validateRequiredString(params.mode, "mode");
  const isPostIncident = params.mode === "POST_INCIDENT_MEMORY_CORRECTION";
  const incidentId = params.incident_id ?? null;

  // Step 1: Fetch data (Tier C — Promise.allSettled)
  const p1 = fetchMemories(ctx, { limit: params.limit ?? 100 });
  const p2 = fetchIncidents(ctx, { since: params.since ?? "30d", until: params.until });
  const p3: Promise<IncidentDetailResponse | null> =
    isPostIncident && incidentId
      ? fetchIncident(ctx, incidentId)
      : Promise.resolve(null);

  const [r1, r2, r3] = await Promise.allSettled([p1, p2, p3]);

  if (r1.status === "rejected") throw noDataError("SreAgentMemory", "memory corpus fetch");
  if (r2.status === "rejected") throw noDataError("Incident", "resolved incidents fetch");

  const memoriesResponse = r1.value;
  const incidentsResponse = r2.value;
  const incidentDetailResponse = r3.status === "fulfilled" ? r3.value : null;
  const incidentDetail = incidentDetailResponse?.incident ?? null;

  // Step 2: Transform
  const memories = extractMemories(memoriesResponse);
  const incidents = extractIncidents(incidentsResponse);
  const classified = isPostIncident
    ? classifyForPostIncident(memories, incidentDetail)
    : classifyForAudit(memories, incidents);
  const sorted = sortMemories(classified, params.mode);
  const summary = buildSummary(sorted, incidents);

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = sorted.length;
  const sinceParsed = params.since ?? "30d";
  const summarySection = `## Memory Corpus Summary\n${formatSummaryKV(summary, params.mode, sinceParsed)}`;
  const tableSection = isPostIncident
    ? formatPostIncidentTable(sorted, maxResults)
    : formatAuditTables(sorted, maxResults);
  const contextLine = `Analyzing ${summary.total_memories} memories against ${summary.incident_count} resolved incidents since ${sinceParsed}`;
  const content = `${contextLine}\n\n${summarySection}\n\n${tableSection}`;
  const shown = Math.min(total, maxResults);
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shown, 0);

  // Step 4: Hints
  const hints: string[] = [
    "SRE Agent memory endpoints require the X-Early-Access header; availability depends on account feature flag enablement per the PagerDuty domain_knowledge behavioral notes.",
    "Memory staleness is determined by keyword token overlap (tokens longer than 3 characters) between memory content and resolved incident titles within the lookback window — this is a heuristic, not semantic analysis.",
    "Pagination applies: if c1.response.more === true, additional memory pages exist but are not fetched automatically; increase limit or implement multi-page fetching for large corpora.",
    "Memory age_days is computed from updated_at timestamp, not created_at, to reflect when the memory was last modified.",
  ];
  if (summary.stale_count > 0) {
    hints.push(
      `${summary.stale_count} memories have no matching resolved incidents in the lookback window and are candidates for archival.`,
    );
  }
  if (summary.total_memories === 0) {
    hints.push(
      "No SRE agent memories found. The memory corpus is empty — confirm the SRE agent has been active and the X-Early-Access header is enabled for this account.",
    );
  }
  if (summary.correction_needed_count > 0) {
    hints.push(
      `${summary.correction_needed_count} memories predating this incident were matched as relevant and may require updating based on the latest resolution outcome.`,
    );
  }
  if (isPostIncident && !incidentId) {
    hints.push(
      "incident_id parameter was not provided; POST_INCIDENT_MEMORY_CORRECTION mode requires incident_id to compute per-incident relevance scores. Incident-level analysis was skipped.",
    );
  }

  return { content: trimmed, hints, pagination };
};

void AgentMemoryHygieneInput;
