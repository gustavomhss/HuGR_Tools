import type { SpectrumProxyAuditParams } from "./schema.js";

export type { SpectrumProxyAuditParams };

// ─── Raw API shapes ──────────────────────────────────────────────

export interface RawSpectrumApp {
  id: string;
  protocol: string;
  dns: { type: string; name: string };
  origin_direct: string[];
  origin_port: number;
  tls: string;
  ip_firewall: boolean;
  proxy_protocol: string;
  traffic_type: string;
  created_on: string;
  modified_on: string;
}

export interface ZoneResponse {
  result: {
    id: string;
    name: string;
    status: string;
    plan: { id: string; name: string; legacy_id: string };
    account: { id: string; name: string };
  };
}

export interface SpectrumAppsListResponse {
  result: RawSpectrumApp[];
  result_info: { count: number; total_count: number };
}

export interface SpectrumAppDetailResponse {
  result: RawSpectrumApp;
}

export interface AnalyticsResponse {
  result: Array<{
    bytes_ingress: number;
    bytes_egress: number;
    client_count: number;
    connections: number;
    minutes_elapsed: number;
  }>;
}

// ─── Transformed / derived types ────────────────────────────────

export interface ParsedApp extends RawSpectrumApp {
  parsed_proto: string;
  parsed_port: number;
}

export interface ZoneInfo {
  id: string;
  name: string;
  status: string;
  plan_id: string;
  plan_name: string;
  plan_legacy_id: string;
  spectrum_supported: boolean;
}

export interface ReferenceConfig {
  id: string;
  protocol: string;
  dns_name: string;
  dns_type: string;
  origin_direct: string;
  origin_port: number;
  tls: string;
  ip_firewall: string;
  proxy_protocol: string;
  traffic_type: string;
}

export interface AnalyticsSummary {
  bytes_ingress: number;
  bytes_egress: number;
  client_count: number;
  connections: number;
  minutes_elapsed: number;
}

export interface ConflictReport {
  conflicting_apps: ParsedApp[];
  conflicting_apps_count: number;
  ports_in_use: number[];
  existing_apps_count: number;
}

// ─── Table row types ─────────────────────────────────────────────

export interface ConflictRow {
  "App ID": string;
  Protocol: string;
  "Edge Port": string;
  "DNS Name": string;
  "Origin Port": string;
  TLS: string;
  Conflict: string;
}

export interface AppRow {
  "App ID": string;
  Protocol: string;
  "Edge Port": string;
  "DNS Name": string;
  "Origin Port": string;
  TLS: string;
  "IP Firewall": string;
  "Traffic Type": string;
}
