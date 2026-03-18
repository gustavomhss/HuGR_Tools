import type { DevicePostureTriageParams } from "./schema.js";

export type { DevicePostureTriageParams };

export interface EnrichedDevice {
  id: string;
  name: string;
  os_version: string;
  warp_version: string;
  last_seen: string;
  connection_status: string;
  colo: string | null;
  fleet_timestamp: string | null;
}

export interface RuleConfig {
  id: string;
  name: string;
  type: string;
  description: string;
  integration_id: string | null;
  operator: string | null;
  value: string | null;
  schedule: string;
  expiration: string;
}

export interface ReferencedIntegration {
  id: string;
  name: string;
  type: string;
  interval: string;
  has_config: boolean;
}

export interface RootCauseAnalysis {
  total_affected: number;
  connected_count: number;
  disconnected_count: number;
  root_cause: string;
  confidence: string;
  recommendation: string;
}
