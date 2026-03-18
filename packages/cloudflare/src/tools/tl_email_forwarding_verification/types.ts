import type { EmailForwardingVerificationParams } from "./schema.js";

export type { EmailForwardingVerificationParams };

// ─── Business logic types ─────────────────────────────────────────

export interface ZoneInfo {
  id: string;
  name: string;
  status: string;
  account_id: string;
  plan_name: string;
}

export interface RoutingStatus {
  enabled: boolean;
  status: string;
  name: string;
  created: string;
  modified: string;
}

export interface ForwardingRule {
  tag: string;
  name: string;
  priority: number;
  enabled: boolean;
  matcher_type: string | null;
  matcher_field: string | null;
  matcher_value: string | null;
  action_type: string | null;
  action_destination: string | null;
}

export interface CatchAllRule {
  enabled: boolean;
  action_type: string | null;
  action_value: string | null;
}

export interface DestinationAddress {
  email: string;
  verified: boolean;
  verified_at: string | null;
  created: string;
}

export interface RelevantDnsRecord {
  id: string;
  type: string;
  name: string;
  content: string;
  ttl: number;
  spf: boolean;
  dmarc: boolean;
}

export interface RequiredDnsRecord {
  type: string;
  name: string;
  content: string;
  ttl: number;
  priority: number | null;
}

export interface DnsAnalysisRecord {
  type: string;
  name: string;
  required_content: string;
  actual_content: string | null;
  status: string;
}

export interface DnsAnalysis {
  records: DnsAnalysisRecord[];
  mx_present: boolean;
  spf_present: boolean;
  dmarc_present: boolean;
  conflicts: DnsAnalysisRecord[];
}

export interface RuleValidation {
  source: string;
  destination: string;
  status: string;
}

export interface VerificationSummary {
  zone_name: string;
  zone_status: string;
  routing_enabled: boolean;
  routing_status: string;
  rules_count: number;
  catch_all_enabled: boolean;
  catch_all_available: boolean;
  total_destinations: number;
  verified_destinations: number;
  unverified_destinations: number;
  mx_present: boolean;
  spf_present: boolean;
  dmarc_present: boolean;
  dns_conflicts_count: number;
  expected_rules_validated: boolean;
  missing_expected_rules: number;
}