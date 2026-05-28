import type { TerminalFleetAuditParams } from "./schema.js";

export type { TerminalFleetAuditParams };

export interface TerminalLocation {
  id: string;
  display_name: string;
}

export interface TerminalConfiguration {
  id: string;
  is_account_default: boolean | null;
  livemode: boolean;
  bbpos_wisepose_e: object | null;
  stripe_s700: object | null;
  tipping: object | null;
  offline: object | null;
}

export interface TerminalReader {
  id: string;
  label: string;
  device_type: string;
  serial_number: string;
  status: string;
  location: string;
  configuration: string | null;
  last_seen_at: number | null;
}

export interface TerminalReaderDetail {
  id: string;
  label: string;
  device_type: string;
  serial_number: string;
  status: string;
  location: string;
  configuration: string | null;
  last_seen_at: number | null;
  ip_address: string | null;
  action: object | null;
  livemode: boolean;
}

export interface ComplianceResult {
  reader_id: string;
  label: string;
  device_type: string;
  serial_number: string;
  actual_config_id: string | null;
  expected_config_id: string;
  result: "PASS" | "FAIL" | "NO_CONFIG" | "UNKNOWN";
  mismatch_detail: string | null;
}

export interface AuditSummary {
  pass_count: number;
  fail_count: number;
  no_config_count: number;
  unknown_count: number;
  total_checked: number;
  location_ready: boolean;
  remediation_list: string[];
  compliance_results: ComplianceResult[];
}
