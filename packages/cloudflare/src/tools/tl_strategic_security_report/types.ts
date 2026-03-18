import type { StrategicSecurityReportParams } from "./schema.js";

export type { StrategicSecurityReportParams };

// ─── API response item shapes ─────────────────────────────────────

export interface InsightItem {
  id: string;
  subject: string;
  severity: string;
  issue_class: string;
  issue_type: string;
  description: string;
  remediation: string;
  dismissed: boolean;
}

export interface SeverityCount {
  severity: string;
  count: number;
}

export interface EventItem {
  id: string;
  title: string;
  category: string;
  target_industries: string[];
  created: string;
  updated: string;
  tlp: string;
}

export interface RfiItem {
  id: string;
  request: string;
  status: string;
  priority: string;
  completed: string;
  summary: string;
  tlp: string;
  created: string;
  updated: string;
}

// ─── API response envelopes ───────────────────────────────────────

export interface InsightsResponse {
  result: InsightItem[];
  result_info?: { page: number; per_page: number; count: number; total_count: number };
}

export interface SeverityResponse {
  result: SeverityCount[];
}

export interface EventsResponse {
  result: EventItem[];
  result_info?: { page: number; per_page: number; count: number; total_count: number };
}

export interface RfisResponse {
  result: RfiItem[];
  result_info?: { page: number; per_page: number; count: number; total_count: number };
}

// ─── Transformation output types ─────────────────────────────────

export interface SeveritySummary {
  critical: number;
  high: number;
  medium: number;
  low: number;
  total: number;
  active_count: number;
}

export interface CategoryEntry {
  category: string;
  count: number;
}

export interface EventLandscape {
  total_events: number;
  categoryDistribution: CategoryEntry[];
  active_industries: string[];
}

export interface CorrelatedIssue extends InsightItem {
  threat_alignment_score: number;
  matched_event_categories: string[];
}

export interface PriorityBreakdown {
  priority: string;
  open: number;
  completed: number;
}

export interface RfiPortfolioAnalysis {
  statusBreakdown: Record<string, number>;
  priority_breakdown: PriorityBreakdown[];
  pir_coverage_score: number;
  covered_categories: string[];
  uncovered_categories: string[];
}

export interface StrategicRecommendation {
  rank: number;
  recommendation: string;
  rationale: string;
  priority: "critical" | "high" | "medium";
  alignment_score: number;
}

// ─── Table row types ──────────────────────────────────────────────

export interface IssueRow {
  Issue: string;
  Severity: string;
  Class: string;
  "Alignment Score": string;
  "Matched Campaign Categories": string;
  Remediation: string;
}

export interface LandscapeRow {
  "Event Category": string;
  Count: string;
  "% of Total": string;
}

export interface PortfolioRow {
  Status: string;
  Count: string;
  Priority: string;
  "PIR Coverage Score": string;
  "Uncovered Categories": string;
}
