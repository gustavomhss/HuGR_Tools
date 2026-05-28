import type { JwtSigningKeyAuditParams } from "./schema.js";

export type { JwtSigningKeyAuditParams };

export interface SigningKeyItem {
  id: string;
  status: string;
  algorithm: string;
  created_at: string;
}

export interface AgedKey extends SigningKeyItem {
  age_days: number;
  is_legacy?: boolean;
  legacy_age_days?: number;
}

export interface PolicyViolation extends AgedKey {
  days_over_limit: number;
}

export interface HealthStatus {
  healthy: boolean | null;
  version: string | null;
}

export interface ComplianceSummary {
  total_keys: number;
  active_keys: number;
  legacy_keys: number;
  policy_violation_count: number;
  oldest_key_age_days: number;
  auth_healthy: boolean | null;
  risk_level: "HIGH" | "MEDIUM" | "LOW";
}

export interface AuditEvent {
  id: string;
  actor_id: string;
  action: string;
  ip_address: string;
  created_at: string;
}

export interface ForensicSummary {
  total_audit_events: number;
  unique_actors: number;
  unique_ips: number;
  suspicious_pattern_detected: boolean;
  window_start: string;
  window_end: string;
}
