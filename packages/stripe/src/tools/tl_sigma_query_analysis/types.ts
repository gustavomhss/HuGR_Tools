import type { SigmaQueryAnalysisParams } from "./schema.js";

export type { SigmaQueryAnalysisParams };

// ─── API response types ──────────────────────────────────────────

export interface ScheduledQueryRunDetail {
  id: string;
  object: string;
  created: number;
  title: string;
  sql: string;
  data_load_time: number;
  status: string;
  result_available_until: number | null;
  error: string | null;
  file?: { id: string; url: string } | null;
}

export interface ScheduledQueryRunList {
  object: string;
  data: ScheduledQueryRunDetail[];
  has_more: boolean;
}

export interface ReportType {
  id: string;
  object: string;
  name: string;
  default_columns: string[];
  data_available_end: number;
  data_available_start: number;
  updated: number;
}

export interface ReportRun {
  id: string;
  object: string;
  created: number;
  status: string;
  succeeded_at: number | null;
  error: string | null;
  report_type: string;
  parameters?: { interval_start: number; interval_end: number } | null;
  result?: { id: string; url: string } | null;
}

// ─── Transformation output types ─────────────────────────────────

export interface PriorRun {
  id: string;
  title: string;
  sql_preview: string;
  status: string;
  created_ts: number;
  result_available_until: number | null;
}

export interface TemplateRun {
  id: string;
  title: string;
  sql: string;
  status: string;
  created_ts: number;
  data_load_time: number;
  result_available_until: number | null;
  file_url: string | null;
  error: string | null;
}

export interface FieldCoverageItem {
  column_name: string;
  used_in_template: boolean;
}

export interface RunStatus {
  id: string;
  status: string;
  succeeded_at: number | null;
  error: string | null;
  report_type: string;
  interval_start: number | null;
  interval_end: number | null;
  download_url: string | null;
}
