import type { CampaignIocInvestigationParams } from "./schema.js";

export type { CampaignIocInvestigationParams };

export interface CampaignEventData {
  id: string;
  name: string;
  description: string;
  severity: string;
  threat_actor: string;
  target_industries: string[];
  created: string;
  updated: string;
  tags: string[];
  dataset_id: string;
}

export interface IndicatorRecord {
  id: string;
  value: string;
  type: string;
  confidence: number;
  last_seen: string;
  tags: string[];
  event_ids: string[];
}

export interface DomainIntelRecord {
  domain: string;
  registrar: string;
  registration_date: string;
  expiration_date: string;
  dns: { a: string[]; mx: string[]; ns: string[] };
  content_categories: string[];
  security_categories: string[];
  risk_score: number;
  hosting_provider: string;
}

export interface IpIntelRecord {
  ip: string;
  asn: number;
  asn_description: string;
  country_code: string;
  belongs_to_current_account: boolean;
  threat_score: number;
  categories: string[];
}

export interface AttackSurfaceIssue {
  id: string;
  type: string;
  severity: string;
  hostname: string;
  ip: string;
  subject: string;
  resolution: string;
  discovered: string;
}

export interface EnrichedDomainIoc extends IndicatorRecord {
  domain_intel: DomainIntelRecord | null;
  unenriched?: boolean;
}

export interface EnrichedIpIoc extends IndicatorRecord {
  ip_intel: IpIntelRecord | null;
  unenriched?: boolean;
}

export interface InfrastructurePattern {
  provider_or_asn: string;
  ioc_count: number;
  indicators: string[];
  country: string;
}

export interface ExposureAssessment {
  exposed_issues: AttackSurfaceIssue[];
  total_iocs: number;
  exposure_score: number;
  by_severity: {
    critical: AttackSurfaceIssue[];
    high: AttackSurfaceIssue[];
    medium: AttackSurfaceIssue[];
    low: AttackSurfaceIssue[];
  };
}

export interface IntelligenceBrief {
  all_iocs: (EnrichedDomainIoc | EnrichedIpIoc)[];
  infrastructure_patterns: InfrastructurePattern[];
  recommendations: string[];
}
