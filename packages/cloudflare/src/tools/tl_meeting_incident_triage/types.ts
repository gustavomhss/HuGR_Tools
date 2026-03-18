import type { MeetingIncidentTriageParams } from "./schema.js";

export type { MeetingIncidentTriageParams };

export interface MeetingDetail {
  id: string;
  title: string;
  preferred_region: string;
  record_on_start: boolean;
  live_stream_on_start: boolean;
  created_at: string;
}

export interface ParticipantRecord {
  id: string;
  name: string;
  clientSpecificId: string;
  presetName: string;
  stageStatus: string;
  webinarType: string;
  userAgent: string;
  ip: string;
  country: string;
  ipType: string;
  createdAt: string;
}

export interface TurnKey {
  id: string;
  name: string;
  uid: string;
  created: string;
  modified: string;
}

export interface PatternAnalysis {
  disconnectionRate: number;
  dominantRegion: string;
  regionalConcentration: number;
  dominantClientType: string;
  clientTypeConcentration: number;
  patternType: "REGIONAL" | "CLIENT_TYPE" | "RANDOM";
  regionCounts: Record<string, number>;
  clientTypeCounts: Record<string, number>;
}

export interface TriageReport {
  rootCause: string;
  recommendation: string;
}

