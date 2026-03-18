import type { PerformanceRegressionAnalysisParams } from "./schema.js";

export type { PerformanceRegressionAnalysisParams };

// ─── API response shapes ──────────────────────────────────────────

export interface ZoneResponse {
  result: {
    id: string;
    name: string;
    account: { id: string; name: string };
    status: string;
    plan: { id: string; name: string };
  };
  success: boolean;
}

export interface RumSiteListResponse {
  result: Array<{
    id: string;
    ruleset_id: string;
    site_tag: string;
    name: string;
    host: string;
    auto_install: boolean;
    enabled: boolean;
    created?: string;
    modified?: string;
  }>;
  result_info: { page: number; per_page: number; count: number; total_count: number };
  success: boolean;
}

export interface RumSiteResponse {
  result: {
    id: string;
    name: string;
    host: string;
    ruleset_id: string;
    auto_install: boolean;
    created?: string;
    modified?: string;
  };
  success: boolean;
}

export interface SpeedTestMetric {
  value: number;
  unit?: string;
}

export interface SpeedTest {
  id: string;
  created_on: string;
  region: string;
  schedule_frequency?: string;
  mobile?: boolean;
  metrics: {
    lcp?: SpeedTestMetric;
    ttfb?: SpeedTestMetric;
    cls?: { value: number };
    performance_score?: { value: number };
    fid?: SpeedTestMetric;
  };
}

export interface SpeedTestsResponse {
  result: { tests: SpeedTest[] };
  result_info: { count: number; total_count: number };
  success: boolean;
}

export interface TrendDataPoint {
  timestamp: string;
  lcp?: SpeedTestMetric;
  ttfb?: SpeedTestMetric;
  cls?: { value: number };
  performance_score?: { value: number };
}

export interface SpeedTrendResponse {
  result: { data: TrendDataPoint[] };
  success: boolean;
}

// ─── Intermediate computed types ──────────────────────────────────

export interface ZoneInfo {
  id: string;
  name: string;
  account_id: string;
}

export interface SiteConfig {
  id: string;
  name: string;
  host: string;
  ruleset_id: string;
  auto_install: boolean;
  created?: string;
  modified?: string;
}

export interface MetricStat {
  before_avg: number | null;
  after_avg: number | null;
  delta: number | null;
  delta_pct: number | null;
  unit: string;
}

export interface MetricsDelta {
  lcp: MetricStat;
  ttfb: MetricStat;
  cls: MetricStat;
  performance_score: MetricStat;
  test_counts: { before: number; after: number };
}

