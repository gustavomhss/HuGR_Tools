import type { MeetingCompliancePackageParams } from "./schema.js";

export type { MeetingCompliancePackageParams };

// ─── Session Overview (KV_PAIRS) ─────────────────────────────────

export interface SessionMetadata {
  id: string;
  meeting_id: string;
  status: string;
  started_at: string;
  ended_at: string;
  duration: number;
  participant_count: number;
  session_duration_minutes: number;
}

// ─── Recording Verification (TABLE) ──────────────────────────────

export interface RecordingItem {
  id: string;
  session_id: string;
  meeting_id: string;
  status: string;
  file_size: number;
  duration: number;
  created_at: string;
  download_url: string;
}

export interface RecordingVerification {
  recordings: RecordingItem[];
  total_recording_duration: number;
  coverage_gap_seconds: number;
  completeness_status: "COMPLETE" | "GAP_DETECTED";
}

// ─── Transcript (LIST) ────────────────────────────────────────────

export interface TranscriptEntry {
  speaker: string;
  text: string;
  start_time: number;
  end_time: number;
}

export interface TranscriptData {
  raw_transcript: string;
  entries: TranscriptEntry[];
}

// ─── Participant Attendance Roster (TABLE) ────────────────────────

export interface ParticipantRosterEntry {
  id: string;
  name: string;
  joined_at: string;
  left_at: string;
  attendance_duration_seconds: number;
  client_type: string;
}

