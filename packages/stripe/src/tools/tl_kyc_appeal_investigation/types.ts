import type { KycAppealInvestigationParams } from "./schema.js";

export type { KycAppealInvestigationParams };

// ─── Transformed output types ─────────────────────────────────────

export interface CustomerProfile {
  id: string;
  email: string;
  name: string | null;
  phone: string | null;
  created_iso: string;
}

export interface SessionHistoryItem {
  id: string;
  status: string;
  type: string;
  created_iso: string;
  last_error_code: string | null;
  last_error_reason: string | null;
}

export interface EnrichedTargetSession extends SessionHistoryItem {
  client_reference_id: string | null;
  options: {
    document: {
      allowed_types: string[];
      require_live_capture: boolean;
      require_matching_selfie: boolean;
      require_id_number: boolean;
    };
  } | null;
}

export interface RejectionConsistency {
  error_code_frequencies: Record<string, number>;
  total_failed_sessions: number;
  is_systematic: boolean;
  dominant_code: string | null;
  target_error_code: string | null;
}

export interface ReportFindings {
  report_id: string;
  report_type: string;
  report_created_iso: string;
  document_check: {
    status: string;
    error_code: string | null;
    error_reason: string | null;
    document_type: string | null;
    issuing_country: string | null;
  };
  selfie_check: {
    status: string | null;
    error_code: string | null;
    error_reason: string | null;
  };
}

// ─── Raw API response types ────────────────────────────────────────

export interface RawVerificationSessionItem {
  id: string;
  status: string;
  type: string;
  created: number;
  customer: string;
  last_error: { code: string; reason: string } | null;
  last_verification_report: string | null;
}

export interface RawVerificationSession {
  id: string;
  status: string;
  type: string;
  created: number;
  customer: string;
  client_reference_id?: string | null;
  last_error: { code: string; reason: string } | null;
  last_verification_report: string | null;
  options?: {
    document?: {
      allowed_types?: string[];
      require_live_capture?: boolean;
      require_matching_selfie?: boolean;
      require_id_number?: boolean;
    };
  } | null;
}

export interface RawVerificationReportItem {
  id: string;
  type: string;
  created: number;
  verification_session: string;
  document: { status: string; error: { code: string; reason: string } | null } | null;
  selfie: { status: string; error: { code: string; reason: string } | null } | null;
}

export interface RawVerificationReportDetail {
  id: string;
  type: string;
  created: number;
  verification_session: string;
  document: {
    status: string;
    error: { code: string; reason: string } | null;
    type?: string | null;
    issuing_country?: string | null;
  } | null;
  selfie: {
    status: string;
    error: { code: string; reason: string } | null;
  } | null;
}

export interface RawCustomer {
  id: string;
  email: string;
  name: string | null;
  phone: string | null;
  created: number;
  metadata: Record<string, unknown>;
}
