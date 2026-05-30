import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import { MeetingIncidentTriageInput } from "./schema.js";
import type {
  MeetingIncidentTriageParams,
  MeetingDetail,
  ParticipantRecord,
  TurnKey,
  PatternAnalysis,
  TriageReport,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";

void MeetingIncidentTriageInput;

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchMeeting(
  ctx: ToolContext<CloudflareClient>,
  params: MeetingIncidentTriageParams,
): Promise<CloudflareResponse<{
  id: string;
  title: string;
  preferred_region: string;
  record_on_start: boolean;
  live_stream_on_start: boolean;
  created_at: string;
}>> {
  const path = `/accounts/${params.account_id}/realtime/kit/${params.app_id}/meetings/${params.meeting_id}`;
  return ctx.provider.get(path, {});
}

async function fetchParticipants(
  ctx: ToolContext<CloudflareClient>,
  params: MeetingIncidentTriageParams,
): Promise<CloudflareResponse<ParticipantRecord[]>> {
  const path = `/accounts/${params.account_id}/realtime/kit/${params.app_id}/meetings/${params.meeting_id}/participants`;
  return ctx.provider.get<ParticipantRecord[]>(path, {});
}

async function fetchTurnKeys(
  ctx: ToolContext<CloudflareClient>,
  params: MeetingIncidentTriageParams,
): Promise<CloudflareResponse<TurnKey[]>> {
  const path = `/accounts/${params.account_id}/calls/turn_keys`;
  return ctx.provider.get<TurnKey[]>(path, {});
}

// ─── Derive helpers ──────────────────────────────────────────────

function deriveClientType(userAgent: string): string {
  return userAgent.split(/\s+/)[0] || "Unknown";
}

function findDominantKey(counts: Record<string, number>): string {
  let dominant = "";
  let max = 0;
  for (const [key, count] of Object.entries(counts)) {
    if (count > max) {
      max = count;
      dominant = key;
    }
  }
  return dominant;
}

// ─── Compute helpers ─────────────────────────────────────────────

function computePatternAnalysis(
  totalCount: number,
  disconnectedParticipants: ParticipantRecord[],
): PatternAnalysis {
  const disconnectedCount = disconnectedParticipants.length;
  const disconnectionRate =
    totalCount > 0 ? Math.round((disconnectedCount / totalCount) * 1000) / 10 : 0;

  const regionCounts: Record<string, number> = {};
  for (const p of disconnectedParticipants) {
    const region = p.country || "Unknown";
    regionCounts[region] = (regionCounts[region] ?? 0) + 1;
  }
  const dominantRegion = findDominantKey(regionCounts);
  const regionalConcentration =
    disconnectedCount > 0 ? (regionCounts[dominantRegion] ?? 0) / disconnectedCount : 0;

  const clientTypeCounts: Record<string, number> = {};
  for (const p of disconnectedParticipants) {
    const ct = deriveClientType(p.userAgent);
    clientTypeCounts[ct] = (clientTypeCounts[ct] ?? 0) + 1;
  }
  const dominantClientType = findDominantKey(clientTypeCounts);
  const clientTypeConcentration =
    disconnectedCount > 0
      ? (clientTypeCounts[dominantClientType] ?? 0) / disconnectedCount
      : 0;

  let patternType: "REGIONAL" | "CLIENT_TYPE" | "RANDOM";
  if (regionalConcentration >= 0.7) {
    patternType = "REGIONAL";
  } else if (clientTypeConcentration >= 0.8) {
    patternType = "CLIENT_TYPE";
  } else {
    patternType = "RANDOM";
  }

  return {
    disconnectionRate,
    dominantRegion,
    regionalConcentration,
    dominantClientType,
    clientTypeConcentration,
    patternType,
    regionCounts,
    clientTypeCounts,
  };
}

function computeTriageReport(
  pattern: PatternAnalysis,
  disconnectedCount: number,
  turnKeyCount: number,
  turnApiDegraded: boolean,
): TriageReport {
  let rootCause: string;
  if (disconnectedCount === 0) {
    rootCause = "PARTICIPANT_SIDE";
  } else if (!turnApiDegraded && turnKeyCount === 0) {
    rootCause = "TURN_EXPIRY";
  } else if (pattern.patternType === "REGIONAL") {
    rootCause = "REGIONAL_NETWORK";
  } else if (pattern.patternType === "CLIENT_TYPE") {
    rootCause = "APP_CONFIG";
  } else {
    rootCause = "PARTICIPANT_SIDE";
  }
  const recommendation =
    pattern.disconnectionRate > 50 || rootCause === "TURN_EXPIRY" ? "FAILOVER" : "CONTINUE";
  return { rootCause, recommendation };
}

// ─── Output builders ─────────────────────────────────────────────

function buildSessionHealthSection(meeting: MeetingDetail): string {
  return [
    "## Session Health",
    `Meeting ID: ${meeting.id}`,
    `Title: ${meeting.title}`,
    `Preferred Region: ${meeting.preferred_region}`,
    `Record On Start: ${meeting.record_on_start}`,
    `Live Stream On Start: ${meeting.live_stream_on_start}`,
    `Created At: ${meeting.created_at}`,
  ].join("\n");
}

function buildParticipantsSection(
  participants: ParticipantRecord[],
  maxRows: number,
): string {
  if (participants.length === 0) {
    return "## Disconnected Participants\nNo disconnected participants";
  }
  const rows: Record<string, string>[] = participants.slice(0, maxRows).map((p) => ({
    "ID": p.id,
    "Name": p.name,
    "Country": p.country || "Unknown",
    "Client Type": deriveClientType(p.userAgent),
    "Stage Status": p.stageStatus,
  }));
  const csv = formatCSV(
    ["ID", "Name", "Country", "Client Type", "Stage Status"],
    rows,
  );
  return `## Disconnected Participants\n${csv}`;
}

function buildPatternSection(
  pattern: PatternAnalysis,
  disconnectedCount: number,
  totalCount: number,
): string {
  return [
    "## Disconnection Pattern Analysis",
    `Total Participants: ${totalCount}`,
    `Disconnected Count: ${disconnectedCount}`,
    `Disconnection Rate: ${pattern.disconnectionRate.toFixed(1)}%`,
    `Pattern Type: ${pattern.patternType}`,
    `Dominant Region: ${pattern.dominantRegion || "N/A"}`,
    `Regional Concentration: ${Math.round(pattern.regionalConcentration * 100)}%`,
    `Dominant Client Type: ${pattern.dominantClientType || "N/A"}`,
    `Client Type Concentration: ${Math.round(pattern.clientTypeConcentration * 100)}%`,
  ].join("\n");
}

function buildTurnSection(turnKeys: TurnKey[], degraded: boolean): string {
  if (degraded) {
    return "## TURN Infrastructure Status\nTURN Infrastructure data unavailable (API access denied or failed)";
  }
  if (turnKeys.length === 0) {
    return "## TURN Infrastructure Status\nNo TURN keys found";
  }
  const rows: Record<string, string>[] = turnKeys.map((k) => ({
    "Key ID": k.id,
    "Name": k.name,
    "Created": k.created,
    "Modified": k.modified,
  }));
  const csv = formatCSV(
    ["Key ID", "Name", "Created", "Modified"],
    rows,
  );
  return `## TURN Infrastructure Status\n${csv}`;
}

function buildRootCauseSection(report: TriageReport): string {
  return [
    "## Root Cause & Recommendation",
    `Root Cause: ${report.rootCause}`,
    `Recommendation: ${report.recommendation}`,
  ].join("\n");
}

function buildHints(
  pattern: PatternAnalysis,
  report: TriageReport,
  disconnectedCount: number,
  totalCount: number,
  turnKeyCount: number,
  turnApiDegraded: boolean,
  degraded: string[],
): string[] {
  const hints: string[] = [
    "Disconnection pattern types: REGIONAL = 70%+ disconnections from one region (ISP/network issue); CLIENT_TYPE = 80%+ disconnections from one client type (SDK/app version bug); RANDOM = distributed across regions and clients (server-side TURN or infrastructure issue)",
    "TURN key list shows active relay credentials; an empty list indicates TURN is misconfigured or all keys have been deleted/expired",
    "participant.stageStatus values: 'onStage' = actively presenting, 'offStage' = in waiting room; participants who fully disconnected will be absent from the active session list",
    "Root cause categories: TURN_EXPIRY = no valid TURN keys; REGIONAL_NETWORK = concentrated regional disconnections; APP_CONFIG = concentrated client-type disconnections; PARTICIPANT_SIDE = random low-volume disconnections",
  ];
  if (pattern.disconnectionRate > 50) {
    hints.push(
      `${disconnectedCount} of ${totalCount} participants disconnected (${pattern.disconnectionRate.toFixed(1)}%) \u2014 threshold exceeded, FAILOVER recommended`,
    );
  }
  if (!turnApiDegraded && turnKeyCount === 0) {
    hints.push(
      "No active TURN keys found \u2014 TURN relay is unavailable; this is the most likely root cause of mass disconnections",
    );
  }
  if (pattern.patternType === "REGIONAL" && pattern.regionalConcentration >= 0.7) {
    hints.push(
      `${Math.round(pattern.regionalConcentration * 100)}% of disconnections originate from region '${pattern.dominantRegion}' \u2014 regional network or ISP issue, not TURN infrastructure`,
    );
  }
  if (pattern.patternType === "CLIENT_TYPE" && pattern.clientTypeConcentration >= 0.8) {
    hints.push(
      `${Math.round(pattern.clientTypeConcentration * 100)}% of disconnections from client type '${pattern.dominantClientType}' \u2014 SDK or app version bug; check recent client deployments`,
    );
  }
  if (report.recommendation === "CONTINUE") {
    hints.push(
      "Disconnection rate is below threshold and TURN infrastructure appears healthy \u2014 current session can continue; monitor for escalation",
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const meetingIncidentTriageHandler = async (
  rawParams: MeetingIncidentTriageParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as MeetingIncidentTriageParams;

  // Step 1: Fetch meeting details (c1 — CRITICAL, sequential)
  const meetingResponse = await fetchMeeting(ctx, params);
  if (!meetingResponse?.result?.id) {
    throw noDataError("Meeting", `meeting '${params.meeting_id}' not found`);
  }
  const meetingResult = meetingResponse.result;

  // Step 1b: Participants (c2 — CRITICAL) and TURN keys (c3 — ENRICHMENT) in parallel
  const [participantsResult, turnKeysResult] = await Promise.allSettled([
    fetchParticipants(ctx, params),
    fetchTurnKeys(ctx, params),
  ]);

  if (participantsResult.status === "rejected") {
    throw noDataError("Meeting", "participants fetch failed");
  }
  const allParticipants: ParticipantRecord[] = participantsResult.value?.result ?? [];

  const degraded: string[] = [];
  let turnApiDegraded = false;
  let turnKeys: TurnKey[] = [];
  if (turnKeysResult.status === "rejected") {
    degraded.push("CallsApp");
    turnApiDegraded = true;
  } else {
    turnKeys = turnKeysResult.value?.result ?? [];
  }

  // Step 2: Transform (t1-t6)
  const meetingDetails: MeetingDetail = {
    id: meetingResult.id,
    title: meetingResult.title,
    preferred_region: meetingResult.preferred_region,
    record_on_start: meetingResult.record_on_start,
    live_stream_on_start: meetingResult.live_stream_on_start,
    created_at: meetingResult.created_at,
  };

  const totalCount = allParticipants.length;
  const disconnectedIds = params.disconnected_participant_ids;
  const disconnectedParticipants =
    disconnectedIds && disconnectedIds.length > 0
      ? allParticipants.filter((p) => disconnectedIds.includes(p.id))
      : allParticipants;
  const disconnectedCount = disconnectedParticipants.length;

  const patternAnalysis = computePatternAnalysis(totalCount, disconnectedParticipants);
  const turnKeyCount = turnKeys.length;
  const triageReport = computeTriageReport(
    patternAnalysis, disconnectedCount, turnKeyCount, turnApiDegraded,
  );

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxRows = getMaxResults("concise");
  const contextLine = `Meeting ${params.meeting_id} triage: ${disconnectedCount} of ${totalCount} participants disconnected (${patternAnalysis.disconnectionRate.toFixed(1)}%)`;

  const content = [
    contextLine,
    buildSessionHealthSection(meetingDetails),
    buildParticipantsSection(disconnectedParticipants, maxRows),
    buildPatternSection(patternAnalysis, disconnectedCount, totalCount),
    buildTurnSection(turnKeys, turnApiDegraded),
    buildRootCauseSection(triageReport),
  ].join("\n\n");

  const shown = Math.min(disconnectedCount, maxRows);
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, disconnectedCount, shown, 0,
  );

  // Step 4: Hints
  const hints = buildHints(
    patternAnalysis, triageReport, disconnectedCount, totalCount,
    turnKeyCount, turnApiDegraded, degraded,
  );

  return { content: trimmed, hints, pagination };
};
