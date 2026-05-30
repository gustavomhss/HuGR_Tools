import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { MeetingCompliancePackageParams } from "./types.js";
import type {
  SessionMetadata,
  RecordingItem,
  RecordingVerification,
  TranscriptData,
  TranscriptEntry,
  ParticipantRosterEntry,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";

// ─── Internal response types ─────────────────────────────────────

interface SessionData {
  id: string;
  meeting_id: string;
  status: string;
  started_at: string;
  ended_at: string;
  duration: number;
  participant_count: number;
}

interface ParticipantData {
  id: string;
  name: string;
  joined_at: string;
  left_at: string;
  duration: number;
  client_type: string;
}

interface TranscriptResponseData {
  transcript: string;
  entries: TranscriptEntry[];
}

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchSession(
  ctx: ToolContext<CloudflareClient>,
  params: MeetingCompliancePackageParams,
): Promise<CloudflareResponse<SessionData>> {
  return ctx.provider.get<SessionData>(
    `/accounts/${params.account_id}/realtime/kit/${params.app_id}/sessions/${params.session_id}`,
  );
}

async function fetchRecordings(
  ctx: ToolContext<CloudflareClient>,
  params: MeetingCompliancePackageParams,
): Promise<CloudflareResponse<RecordingItem[]>> {
  const queryParams: Record<string, string> = { session_id: params.session_id };
  return ctx.provider.get<RecordingItem[]>(
    `/accounts/${params.account_id}/realtime/kit/${params.app_id}/recordings`,
    queryParams,
  );
}

async function fetchTranscript(
  ctx: ToolContext<CloudflareClient>,
  params: MeetingCompliancePackageParams,
): Promise<CloudflareResponse<TranscriptResponseData>> {
  return ctx.provider.get<TranscriptResponseData>(
    `/accounts/${params.account_id}/realtime/kit/${params.app_id}/sessions/${params.session_id}/transcript`,
  );
}

async function fetchParticipants(
  ctx: ToolContext<CloudflareClient>,
  params: MeetingCompliancePackageParams,
): Promise<CloudflareResponse<ParticipantData[]>> {
  return ctx.provider.get<ParticipantData[]>(
    `/accounts/${params.account_id}/realtime/kit/${params.app_id}/sessions/${params.session_id}/participants`,
  );
}

// ─── Compute helpers ──────────────────────────────────────────────

function computeRecordingVerification(
  recordings: RecordingItem[],
  sessionDuration: number,
  sessionId: string,
  meetingId: string,
): RecordingVerification {
  const filtered = recordings.filter(
    (r) => r.session_id === sessionId || r.meeting_id === meetingId,
  );
  const totalDuration = filtered.reduce((sum, r) => sum + (r.duration ?? 0), 0);
  const coverageGap = sessionDuration - totalDuration;
  return {
    recordings: filtered,
    total_recording_duration: totalDuration,
    coverage_gap_seconds: coverageGap,
    completeness_status: coverageGap <= 5 ? "COMPLETE" : "GAP_DETECTED",
  };
}

function computeParticipantRoster(
  participants: ParticipantData[],
): ParticipantRosterEntry[] {
  return participants
    .map((p) => ({
      id: p.id,
      name: p.name,
      joined_at: p.joined_at,
      left_at: p.left_at,
      attendance_duration_seconds: Math.round(
        (new Date(p.left_at).getTime() - new Date(p.joined_at).getTime()) / 1000,
      ),
      client_type: p.client_type,
    }))
    .sort((a, b) => new Date(a.joined_at).getTime() - new Date(b.joined_at).getTime());
}

function extractTranscriptData(
  response: CloudflareResponse<TranscriptResponseData> | null,
): TranscriptData | null {
  if (!response || !response.result) return null;
  return {
    raw_transcript: response.result.transcript ?? "",
    entries: response.result.entries ?? [],
  };
}

// ─── Format helpers ───────────────────────────────────────────────

function buildSessionOverview(meta: SessionMetadata): string {
  return [
    "## Session Overview",
    "",
    `Session ID:         ${meta.id}`,
    `Meeting ID:         ${meta.meeting_id}`,
    `Status:             ${meta.status}`,
    `Started At:         ${meta.started_at}`,
    `Ended At:           ${meta.ended_at}`,
    `Duration:           ${meta.session_duration_minutes}m (${meta.duration}s)`,
    `Participant Count:  ${meta.participant_count}`,
  ].join("\n");
}

function buildRecordingSection(recVerif: RecordingVerification): string {
  const summary =
    `Completeness: ${recVerif.completeness_status} | ` +
    `Total Recording: ${recVerif.total_recording_duration}s | ` +
    `Coverage Gap: ${recVerif.coverage_gap_seconds}s`;
  if (recVerif.recordings.length === 0) {
    return `## Recording Verification\n\n${summary}\n\nNo recordings found for this session.`;
  }
  const rows: Record<string, string>[] = recVerif.recordings.map((r) => ({
    "Recording ID": r.id,
    "Status": r.status,
    "Duration (s)": String(r.duration),
    "Created At": r.created_at,
    "Completeness": recVerif.completeness_status,
  }));
  const headers = ["Recording ID", "Status", "Duration (s)", "Created At", "Completeness"];
  const csv = formatCSV(headers, rows);
  return `## Recording Verification\n\n${summary}\n\n${csv}`;
}

function buildTranscriptSection(transcriptData: TranscriptData | null): string {
  if (transcriptData === null) {
    return "## Meeting Transcript\n\nTranscript not available for this session.";
  }
  if (transcriptData.entries.length === 0) {
    return "## Meeting Transcript\n\nNo transcript entries recorded.";
  }
  const lines = transcriptData.entries
    .map((e) => `- [${e.speaker} ${e.start_time}s-${e.end_time}s]: ${e.text}`)
    .join("\n");
  return `## Meeting Transcript\n\n${lines}`;
}

// ─── Handler ──────────────────────────────────────────────────────

export const meetingCompliancePackageHandler = async (
  rawParams: MeetingCompliancePackageParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as MeetingCompliancePackageParams;

  // Step 1: Fetch data in parallel (Tier B — Promise.allSettled)
  const [sessionResult, recordingsResult, transcriptResult, participantsResult] =
    await Promise.allSettled([
      fetchSession(ctx, params),
      fetchRecordings(ctx, params),
      fetchTranscript(ctx, params),
      fetchParticipants(ctx, params),
    ]);

  if (sessionResult.status === "rejected") throw noDataError("Session", "session fetch failed");
  if (participantsResult.status === "rejected") throw noDataError("Participant", "participants fetch failed");

  const sessionResponse = sessionResult.value;
  const participantsResponse = participantsResult.value;
  const recordingsData =
    recordingsResult.status === "fulfilled"
      ? recordingsResult.value.result ?? []
      : [];
  const transcriptResponse =
    transcriptResult.status === "fulfilled" ? transcriptResult.value : null;

  const degraded: string[] = [];
  if (recordingsResult.status === "rejected") degraded.push("Recordings");
  if (transcriptResult.status === "rejected") degraded.push("Transcript");

  // Step 2: Transform (t1-t4)
  const rawSession = sessionResponse.result;
  const sessionMetadata: SessionMetadata = {
    ...rawSession,
    session_duration_minutes: Math.round(rawSession.duration / 60),
  };

  const recVerification = computeRecordingVerification(
    recordingsData,
    sessionMetadata.duration,
    params.session_id,
    sessionMetadata.meeting_id,
  );
  const transcriptData = extractTranscriptData(transcriptResponse);
  const participantRoster = computeParticipantRoster(participantsResponse.result);

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxParticipants = getMaxResults("concise");
  const totalParticipants = participantRoster.length;
  const shownParticipants = participantRoster.slice(0, maxParticipants);

  const partHeaders = [
    "Participant ID", "Name", "Joined At", "Left At", "Attendance Duration (s)", "Client Type",
  ];
  const partRows: Record<string, string>[] = shownParticipants.map((p) => ({
    "Participant ID": p.id,
    "Name": p.name,
    "Joined At": p.joined_at,
    "Left At": p.left_at,
    "Attendance Duration (s)": String(p.attendance_duration_seconds),
    "Client Type": p.client_type,
  }));
  const participantSection =
    `## Participant Attendance Roster\n\n` +
    formatCSV(partHeaders, partRows);

  const contextLine =
    `Compliance package for session ${params.session_id} \u2014 ` +
    `${participantRoster.length} participants, ${recVerification.recordings.length} recordings, ` +
    `session duration ${sessionMetadata.session_duration_minutes}m`;

  const rawContent = [
    contextLine,
    buildSessionOverview(sessionMetadata),
    buildRecordingSection(recVerification),
    participantSection,
    buildTranscriptSection(transcriptData),
  ].join("\n\n");

  const { content: trimmed, pagination } = enforceTokenBudget(
    rawContent, budget, totalParticipants, shownParticipants.length, 0,
  );

  // Step 4: Hints
  const hints: string[] = [
    "Recording completeness is verified by comparing total recording duration against session duration (\u00b15 second tolerance).",
    "Participant attendance duration is calculated as left_at minus joined_at for each participant entry.",
  ];
  if (recVerification.coverage_gap_seconds > 5) {
    hints.push(
      `Recording gap of ${recVerification.coverage_gap_seconds}s detected \u2014 compliance package flagged as INCOMPLETE`,
    );
  }
  if (transcriptData === null) {
    hints.push("Transcript unavailable \u2014 compliance package assembled without transcript data");
  }
  if (participantRoster.length === 0) {
    hints.push("No participant records found for this session \u2014 attendance roster is empty");
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};
