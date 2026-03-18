import type { WeeklyThreatLandscapeParams } from "./schema.js";

export type { WeeklyThreatLandscapeParams };

// ─── API response shapes ──────────────────────────────────────────

export interface TimeseriesSerie {
  timestamps: string[];
  [vectorName: string]: string[];
}

export interface L3TimeseriesResponse {
  meta: { dateRange: Array<{ startTime: string; endTime: string }> };
  serie_0: TimeseriesSerie;
}

export interface L7TimeseriesResponse {
  meta: { dateRange: Array<{ startTime: string; endTime: string }> };
  serie_0: TimeseriesSerie;
}

export interface BGPHijackEvent {
  id: number;
  hijacker_asn: number;
  hijacker_country: string;
  min_hijack_ts: string;
  max_hijack_ts: string;
  prefixes: string[];
  peer_ip_count: number;
  confidence_score: number;
  event_type: number;
  duration: number;
  is_stale: boolean;
  tags: Array<{ name: string; score: number }>;
  victim_asns: number[];
  victim_countries: string[];
}

export interface BGPLeakEvent {
  id: number;
  leak_asn: number;
  leak_count: number;
  leak_seg: number[];
  leak_type: number;
  countries: string[];
  detected_ts: string;
  finished: boolean;
  max_ts: string;
  min_ts: string;
  origin_count: number;
  peer_count: number;
  prefix_count: number;
}

export interface BGPHijackResponse {
  asn_info: Array<{ asn: number; org_name: string; country_code: string }>;
  events: BGPHijackEvent[];
  total_monitors: number;
}

export interface BGPLeakResponse {
  asn_info: Array<{ asn: number; org_name: string; country_code: string }>;
  events: BGPLeakEvent[];
}

export interface OutageAnnotation {
  id: string;
  dataSource: string;
  description: string;
  scope: string | null;
  startDate: string;
  endDate: string | null;
  locations: string[];
  asns: number[];
  eventType: string;
  linkedUrl: string;
  locationsDetails: Array<{ code: string; name: string }>;
  outage: {
    outageCause: string;
    outageType: string;
  };
}

export interface OutageResponse {
  annotations: OutageAnnotation[];
}

export interface TopAttackEntry {
  originCountryAlpha2: string;
  targetCountryAlpha2: string;
  value: string;
  rank: number;
}

export interface TopAttacksResponse {
  top_0: TopAttackEntry[];
  meta: Record<string, unknown>;
}

// ─── Intermediate computation types ──────────────────────────────

export interface WoWEntry {
  key: string;
  current_pct: number;
  previous_pct: number;
  wow_delta: number | null;
}

export interface BGPMergedEvent {
  type: string;
  asn: number;
  asName: string;
  country: string;
  eventDateStart: string;
  eventDateEnd: string | null;
  prefixCount: number;
  confidence: string;
}

export interface OutageEntry {
  id: string;
  name: string;
  locations: string;
  scope: string;
  sector: string;
  eventType: string;
  startDate: string;
  endDate: string | null;
  description: string;
}

export interface TopTargetEntry {
  rank: number;
  originCountry: string;
  targetCountry: string;
  attackVolume: string;
}
