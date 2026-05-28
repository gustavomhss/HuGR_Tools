import type { ReplayEvidenceHarvestParams } from "./schema.js";

export type { ReplayEvidenceHarvestParams };

export interface ProjectListItem {
  id: string;
  slug: string;
  name: string;
  platform: string;
  status: string;
}

export interface ReplayListItem {
  id: string;
  replayId: string;
  startedAt: string;
  finishedAt: string;
  duration: number;
  errorIds: string[];
  user: { email: string; username: string; ip: string };
  urls: string[];
  countErrors: number;
  activity: number;
}

export interface ReplayDetailResponse {
  id: string;
  replayId: string;
  startedAt: string;
  finishedAt: string;
  duration: number;
  errorIds: string[];
  urls: string[];
  user: { email: string; username: string; ip: string; id: string };
  countErrors: number;
  activity: number;
  platform: string;
  browser: { name: string; version: string };
  device: { name: string; brand: string; model: string };
  os: { name: string; version: string };
  sdk: { name: string; version: string };
}

export interface EnrichedReplayDetail extends ReplayDetailResponse {
  browser_info: string;
  device_info: string;
  duration_min: number;
  duration_sec: number;
  duration_formatted: string;
}

export interface IssueItem {
  id: string;
  title: string;
  status: string;
  priority: string;
  firstSeen: string;
  lastSeen: string;
  count: string;
  permalink: string;
  project: { id: string; slug: string; name: string };
  assignedTo: string | null;
}

export interface CorrelationBundle {
  replay: EnrichedReplayDetail;
  correlated_issues: IssueItem[];
  error_count: number;
  matched_issue_count: number;
  unmatched_error_ids: string[];
}

export interface EscalationSummary {
  escalation_grade: string;
  has_fatal: boolean;
  has_unresolved: boolean;
  top_issue: IssueItem | null;
  unmatched_error_ids: string[];
  issue_resolution_rate: number | null;
}
