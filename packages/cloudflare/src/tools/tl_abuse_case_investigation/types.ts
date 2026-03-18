import type { AbuseCaseInvestigationParams } from "./schema.js";

export type { AbuseCaseInvestigationParams };

export interface AbuseReportResult {
  id: string;
  type: string;
  status: string;
  created_at: string;
  updated_at: string;
  content: string;
  urls: string[];
  reporter_email: string;
  reported_account_id: string;
}

export interface EmailEntry {
  id: string;
  subject: string;
  from_address: string;
  to_address: string;
  body: string;
  sent_at: string;
  direction: string;
}

export interface MitigationEntry {
  id: string;
  type: string;
  status: string;
  applied_at: string;
  description: string;
  enforcer: string;
}

export interface AccountResult {
  id: string;
  name: string;
  created_on: string | null;
  settings?: {
    enforce_twofactor: boolean;
  };
}

export interface CaseSummary {
  report_id: string;
  report_type: string;
  current_status: string;
  created_at: string;
  email_count: number;
  mitigation_count: number;
  account_name: string;
  has_active_appeal: boolean;
}
