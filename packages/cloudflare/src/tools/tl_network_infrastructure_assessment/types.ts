import type { NetworkInfrastructureAssessmentParams } from "./schema.js";

export type { NetworkInfrastructureAssessmentParams };

// ─── API response types ──────────────────────────────────────────

export interface TunnelConnection {
  colo_name: string;
  is_pending_reconnect: boolean;
  uuid: string;
  origin_ip: string;
  opened_at?: string;
}

export interface TunnelRecord {
  id: string;
  name: string;
  status: string;
  tun_type: string;
  connections: TunnelConnection[];
  created_at: string;
  deleted_at: string | null;
  metadata?: Record<string, unknown>;
  remote_config?: boolean;
}

export interface TunnelsListResponse {
  result: TunnelRecord[];
  success: boolean;
  result_info?: {
    count: number;
    page: number;
    per_page: number;
    total_count: number;
  };
}

export interface TunnelDetailResponse {
  result: TunnelRecord | null;
  success: boolean;
}

export interface GatewayRuleRecord {
  id: string;
  name: string;
  action: string;
  enabled: boolean;
  filters: string[];
  precedence: number;
  description: string;
}

export interface GatewayRulesListResponse {
  result: GatewayRuleRecord[];
  success: boolean;
  result_info?: {
    count: number;
    total_count: number;
  };
}

export interface DevicePolicyRecord {
  policy_id: string;
  name: string;
  match: string;
  precedence: number;
  enabled: boolean;
  default: boolean;
  description: string;
  service_mode_v2?: { mode: string; port: number };
  include?: Record<string, unknown>[];
  exclude?: Record<string, unknown>[];
}

export interface DevicePoliciesListResponse {
  result: DevicePolicyRecord[];
  success: boolean;
}

// ─── Derived / transformed types ─────────────────────────────────

export interface TunnelInventoryItem {
  id: string;
  name: string;
  status: string;
  tun_type: string;
  connections_count: number;
  active_connections: number;
  created_at: string;
  deleted_at: string | null;
}

export interface GatewayRuleItem {
  id: string;
  name: string;
  action: string;
  enabled: boolean;
  rule_type: string;
  precedence: number;
  description: string;
}

export interface GatewayRulesData {
  rules: GatewayRuleItem[];
  byType: {
    dns: GatewayRuleItem[];
    http: GatewayRuleItem[];
    l4: GatewayRuleItem[];
  };
  activeCount: number;
  disabledCount: number;
}

export interface DevicePolicyItem {
  policy_id: string;
  name: string;
  match: string;
  precedence: number;
  enabled: boolean;
  is_default: boolean;
}

// ─── Assessment report types ──────────────────────────────────────

export interface BranchOnboardingReport {
  mode: "branch_onboarding";
  active_tunnels: number;
  total_tunnels: number;
  readiness_score: number;
  gateway_coverage: {
    dns_rules: number;
    http_rules: number;
    network_rules: number;
  };
  recommended_tunnel_count: "sufficient" | "needs_expansion";
  ip_ranges_to_route: string[];
  location: string;
}

export interface TunnelFailoverReport {
  mode: "tunnel_failover";
  target_tunnel: TunnelInventoryItem | null;
  failover_candidates: TunnelInventoryItem[];
  redundancy_gap: "CRITICAL" | "LOW" | "ADEQUATE";
  connection_details: TunnelConnection[];
  pending_reconnects: number;
}

export type AssessmentReport = BranchOnboardingReport | TunnelFailoverReport;

