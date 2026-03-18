import type { BatchIntelligenceEnrichmentParams } from "./schema.js";

export type { BatchIntelligenceEnrichmentParams };

// ─── API response types ──────────────────────────────────────────

export interface RiskType {
  id: number;
  super_category_id: number;
  name: string;
}

export interface IpIntelResponse {
  result: {
    ip: string;
    risk_types: RiskType[];
    asn: number | null;
    as_organization: string | null;
    country: string | null;
    belongs_to_ref: {
      id: number;
      value: string;
      type: string;
      country: string;
      description: string;
    } | null;
  } | null;
}

export interface DomainIntelEntry {
  domain: string;
  risk_types: RiskType[];
  resolves_to_refs: Array<{ id: number; value: string; type: string }>;
  popularity_rank: number | null;
  application: { id: number; name: string } | null;
}

export interface DomainIntelResponse {
  result: DomainIntelEntry[] | null;
}

export interface Cf1EventEntry {
  id: string;
  title: string;
  dataset_id: string;
  indicator_count: number;
  category: { id: number; name: string };
  target_industries: string[];
  created: string;
  updated: string;
}

export interface Cf1EventsResponse {
  result: Cf1EventEntry[] | null;
}

export interface BrandAlertEntry {
  id: string;
  status: string;
  url: string;
  disposition: string;
  alert_type: string;
  brand: string;
  created_at: string;
  updated_at: string;
}

export interface BrandAlertsResponse {
  result: BrandAlertEntry[] | null;
}

// ─── Enriched indicator types ────────────────────────────────────

export interface EnrichedIndicator {
  value: string;
  type: "ip" | "domain";
  risk_types: RiskType[];
  cf1_coverage: boolean;
  classification: "confirmed_malicious" | "suspicious" | "benign";
  evidence: string;
  asn: number | null;
  as_organization: string | null;
  country: string | null;
  resolves_to_refs: Array<{ id: number; value: string; type: string }>;
  popularity_rank: number | null;
  application: { id: number; name: string } | null;
}

// ─── Stats types ──────────────────────────────────────────────────

export interface ClassificationStats {
  total: number;
  confirmed_malicious: number;
  suspicious: number;
  benign: number;
  cf1_coverage_count: number;
  cf1_coverage_pct: string;
}

export interface BrandMonitoringStats {
  total: number;
  verified: number;
  refuted: number;
  pending: number;
  false_positive_rate: string;
  alert_type_breakdown: Record<string, number>;
}
