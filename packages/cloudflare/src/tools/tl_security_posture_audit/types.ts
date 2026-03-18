import type { SecurityPostureAuditParams } from "./schema.js";

export type { SecurityPostureAuditParams };

export interface ZoneRecord {
  id: string;
  name: string;
  status: string;
  account: { id: string; name: string };
}

export interface CertificateRecord {
  id: string;
  expires_on: string;
  signature: string;
  status: string;
}

export interface CertPack {
  id: string;
  type: string;
  hosts: string[];
  certificates: CertificateRecord[];
  status: string;
  validation_type: string;
}

export interface RulesetRecord {
  id: string;
  name: string;
  description: string;
  kind: string;
  phase: string;
  last_updated: string;
}

export interface FirewallRuleRecord {
  id: string;
  description: string;
  filter: { id: string; expression: string };
  action: string;
  priority: number;
  paused: boolean;
}

export interface ListRecord {
  id: string;
  name: string;
  kind: string;
  description: string;
  num_items: number;
  num_referencing_filters: number;
  modified_on: string;
}

export interface CertAuditRow {
  zone_name: string;
  zone_id: string;
  cert_id: string;
  cert_type: string;
  hosts: string;
  expires_on: string;
  days_until_expiry: number;
  expiry_status: string;
}

export interface WafCoverageRow {
  zone_name: string;
  zone_id: string;
  ruleset_count: string;
  waf_rulesets_summary: string;
  has_managed_waf: string;
  has_custom_waf: string;
  waf_coverage_status: string;
}

export interface ListAuditRow {
  name: string;
  kind: string;
  num_items: string;
  num_referencing_filters: string;
  modified_on: string;
  days_since_modified: string;
  staleness_status: string;
}

export interface ComplianceSummary {
  expired_certs: number;
  expiring_certs: number;
  zones_no_waf: number;
  zones_partial_waf: number;
  stale_lists: number;
  total_zones: number;
}
