import type { DexBaselineAssessmentParams } from "./schema.js";

export type { DexBaselineAssessmentParams };

export interface ResultInfo {
  page: number;
  per_page: number;
  count: number;
  total_count: number;
}

export interface DexTestOverview {
  test_id: string;
  name: string;
  target: string;
  kind: string;
  device_count: number;
  avg_tracker_score: number;
  scheduled: boolean;
  enabled: boolean;
}

export interface UniqueDeviceCount {
  test_id: string;
  test_name: string;
  unique_device_count: number;
}

export interface DexRule {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  expression: string;
  precedence: number;
}

export interface FleetDevice {
  device_id: string;
  device_name: string;
  colo: string;
  status: string;
  platform: string;
  version: string;
}

export interface TestWithParticipation extends DexTestOverview {
  unique_device_count: number;
}

export interface CapacitySummary {
  total_tests: number;
  http_tests: number;
  traceroute_tests: number;
  total_unique_devices: number;
  avg_participation_rate: number;
}

export interface FleetColoGroup {
  colo: string;
  device_count: number;
  platform_breakdown: Record<string, number>;
}
