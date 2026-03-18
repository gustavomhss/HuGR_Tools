import type { EmailAuthRemediationParams } from "./schema.js";

export type { EmailAuthRemediationParams };

export interface TxtRecord {
  id: string;
  name: string;
  content: string;
  ttl: number;
}

export interface ZoneInfo {
  id: string;
  name: string;
  status: string;
  name_servers: string[];
}

export interface DkimSelector {
  selector: string;
  name: string;
  status: string;
  content: string;
}

export interface SpfAnalysis {
  spf_status: "OK" | "MISSING" | "INVALID";
  spf_issues: string[];
  spf_lookup_count: number;
  spf_all_qualifier: string | null;
  spf_full_content: string | null;
  spf_records: TxtRecord[];
}

export interface DmarcAnalysis {
  dmarc_status: "OK" | "MISSING" | "INVALID";
  dmarc_policy: string | null;
  dmarc_issues: string[];
  dmarc_records: TxtRecord[];
}

export interface DkimAnalysis {
  dkim_selectors: DkimSelector[];
}

export interface RoutingConflict {
  type: string;
  name: string;
  existing_content: string;
  routing_requires: string;
}

export interface RemediationItem {
  priority: number;
  record_type: string;
  record_name: string;
  action: string;
  content: string;
  rationale: string;
}