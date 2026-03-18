import type { ConnectivityInvestigationParams } from "./schema.js";

export type { ConnectivityInvestigationParams };

// ─── API Response Types ──────────────────────────────────────────

export interface DexTestEntry {
  test_id: string;
  name: string;
  kind: string;
  target_host: string;
  device_count: number;
  avg_latency_ms: number;
  status: string;
}

export interface DexTestsResponse {
  result: DexTestEntry[];
  result_info: { count: number; total_count: number };
}

export interface FleetTimePoint {
  timestamp: string;
  connected_device_count: number;
  disconnected_device_count: number;
}

export interface FleetStatusResponse {
  result: {
    time_series: FleetTimePoint[];
  };
}

export interface WarpChangeEvent {
  timestamp: string;
  event_type: string;
  device_id: string;
  colo: string;
}

export interface WarpChangeEventsResponse {
  result: WarpChangeEvent[];
  result_info: { count: number };
}

export interface TunnelConnection {
  id: string;
  status: string;
  colo_name: string;
}

export interface TunnelEntry {
  id: string;
  name: string;
  status: string;
  connections: TunnelConnection[];
  created_at: string;
  deleted_at: string | null;
}

export interface TunnelsResponse {
  result: TunnelEntry[];
}

export interface GatewaySettings {
  antivirus?: { enabled: boolean };
  block_page?: { enabled: boolean };
  tls_decrypt?: { enabled: boolean };
  activity_log?: { enabled: boolean };
  browser_isolation?: { enabled: boolean };
  fips?: { tls: boolean };
}

export interface GatewayConfigResult {
  settings: GatewaySettings;
  created_at: string;
  updated_at: string;
}

export interface GatewayConfigResponse {
  result: GatewayConfigResult;
}

// ─── Intermediate Computation Types ──────────────────────────────

export interface FleetTimelineEntry {
  timestamp: string;
  connected_device_count: number;
  disconnected_device_count: number;
  delta_disconnected: number;
  spike: boolean;
}

export interface ChangeEventGroup {
  colo: string;
  event_count: number;
  event_types: string[];
  events: WarpChangeEvent[];
}

export interface TunnelHealthEntry {
  id: string;
  name: string;
  status: string;
  health_status: string;
  active_connections: number;
  colo_names: string[];
}

export interface GatewaySettingPair {
  key: string;
  value: string;
}

export interface CorrelatedTimelineEntry extends FleetTimelineEntry {
  correlated_events: WarpChangeEvent[];
}

export interface BottleneckAssessment {
  layer: string;
  evidence: string;
  investigation_mode: string;
  degraded_test_count: number;
  unhealthy_tunnel_count: number;
  spike_count: number;
  total_change_events: number;
  active_test_count: number;
}

