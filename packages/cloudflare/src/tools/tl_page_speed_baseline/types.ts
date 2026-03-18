import type { PageSpeedBaselineParams } from "./schema.js";

// Re-export params type
export type { PageSpeedBaselineParams };

// ─── API response types ──────────────────────────────────────────

export interface RegionEntry {
  label: string;
  value: string;
}

export interface AvailabilityApiResponse {
  result: {
    quota: {
      plan: string;
      remainingTests: number;
      remainingSchedules: number;
      quotasPerPlan: {
        value: {
          free: number;
          pro: number;
          business: number;
          enterprise: number;
        };
      };
    };
    regions: RegionEntry[];
    regionsPerPlan: Record<string, RegionEntry[]>;
  };
}

export interface SpeedTestReport {
  performanceScore: number;
  lcp: number;
  cls: number;
  fcp: number;
  tbt: number;
}

export interface SpeedTestEntry {
  id: string;
  url: string;
  date: string;
  region: RegionEntry;
  scheduleFrequency: string | null;
  desktopReport: SpeedTestReport | null;
  mobileReport: SpeedTestReport | null;
}

export interface SpeedPageEntry {
  url: string;
  region: RegionEntry;
  scheduleFrequency: string;
  tests: SpeedTestEntry[];
}

export interface PagesApiResponse {
  result: SpeedPageEntry[];
}

export interface RumSettingsApiResponse {
  result: {
    id: string;
    editable: boolean;
    value: string;
  };
}

export interface RumRule {
  id: string;
  host: string;
  paths: string[];
  inclusive: boolean;
  is_paused: boolean;
  priority: number;
}

export interface RumSiteEntry {
  site_tag: string;
  site_token: string;
  created: string;
  auto_install: boolean;
  ruleset: {
    id: string;
    zone_name: string;
    zone_tag: string;
    enabled: boolean;
  };
  rules: RumRule[];
}

export interface RumSiteListApiResponse {
  result: RumSiteEntry[];
  result_info?: {
    page: number;
    per_page: number;
    count: number;
    total_count: number;
  };
}

// ─── Transformed data types ──────────────────────────────────────

export interface AvailabilityInfo {
  planName: string;
  remainingTests: number;
  remainingSchedules: number;
  availableRegions: RegionEntry[];
  quotasPerPlan: Record<string, number>;
}

export interface ExistingPageEntry {
  url: string;
  region: string;
  scheduleFrequency: string;
  latestDesktopScore: number | null;
  latestDate: string | null;
}

export interface ExistingPages {
  hasExistingSpeedTest: boolean;
  matchingEntries: ExistingPageEntry[];
  allPagesCount: number;
}

export interface RumStatus {
  mode: string;
  enabled: boolean | "manual";
  editable: boolean;
}

export interface RumMatchingSite {
  site_tag: string;
  ruleset_id: string;
  zone_name: string;
  ruleCount: number;
  coveringRules: RumRule[];
}

export interface RumCoverage {
  sitesChecked: number;
  matchingSites: RumMatchingSite[];
  coverageExists: boolean;
  error?: string;
}

