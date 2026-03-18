import type { ClientSideThreatAnalysisParams } from "./schema.js";

export type { ClientSideThreatAnalysisParams };

export interface ScriptListItem {
  id: string;
  url: string;
  hash: string;
  js_integrity_score: number;
  fetched_at: string;
  first_seen_at: string;
  last_seen_at: string;
  status: string;
  page_urls: string[];
  domain_reported_malicious: boolean;
  url_contains_cdn_cgi_path: boolean;
}

export interface ScriptDetail {
  id: string;
  url: string;
  hash: string;
  js_integrity_score: number;
  obfuscation_score?: number;
  dataflow_score?: number;
  fetched_at: string;
  first_seen_at: string;
  last_seen_at: string;
  first_page_url?: string;
  status: string;
  page_urls?: string[];
  domain_reported_malicious: boolean;
  connection_urls?: string[];
}

export interface PolicyItem {
  id: string;
  description: string;
  action: string;
  expression: string;
  enabled: boolean;
  value: string;
}

export interface PageShieldConfig {
  enabled: boolean;
  updated_at: string;
  use_cloudflare_reporting_endpoint: boolean;
  use_connection_url_path: boolean;
}

export interface ConnectionObject {
  url: string;
  domain: string;
  is_external: boolean;
  exfil_flag: boolean;
}

export interface ConnectionsAnalysis {
  connectionObjects: ConnectionObject[];
  totalConnections: number;
  uniqueDomains: number;
  externalDomains: string[];
  potentialExfilDomains: string[];
}
