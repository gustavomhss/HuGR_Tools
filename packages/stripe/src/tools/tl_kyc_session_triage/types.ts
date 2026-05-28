import type { KycSessionTriageParams } from "./schema.js";

export type { KycSessionTriageParams };

export interface VerificationSession {
  id: string;
  object: string;
  status: string;
  type: string;
  customer: string | null;
  last_verification_report: string | null;
  last_error: { code: string; reason: string } | null;
  created: number;
  options: {
    document: {
      require_id_number: boolean;
      require_live_capture: boolean;
      require_matching_selfie: boolean;
      allowed_types: string[];
    };
  } | null;
  url: string;
  metadata: Record<string, unknown>;
}

export interface VerificationReport {
  id: string;
  object: string;
  type: string;
  created: number;
  verification_session: string;
  document: {
    status: string;
    error: { code: string; reason: string } | null;
    first_name: string | null;
    last_name: string | null;
    expiry_date: { day: number; month: number; year: number } | null;
    type: string | null;
    address: {
      city: string | null;
      country: string | null;
      line1: string | null;
      postal_code: string | null;
      state: string | null;
    } | null;
  } | null;
  selfie: {
    status: string;
    error: { code: string; reason: string } | null;
  } | null;
  id_number: {
    status: string;
    error: { code: string; reason: string } | null;
    id_number_type: string | null;
  } | null;
}

export interface SessionListResponse {
  object: string;
  data: SessionHistoryItem[];
  has_more: boolean;
}

export interface SessionHistoryItem {
  id: string;
  status: string;
  type: string;
  created: number;
  last_error: { code: string; reason: string } | null;
}

export interface CustomerResponse {
  id: string;
  object: string;
  email: string | null;
  name: string | null;
  phone: string | null;
  created: number;
  address: {
    city: string | null;
    country: string | null;
    line1: string | null;
    line2: string | null;
    postal_code: string | null;
    state: string | null;
  } | null;
  metadata: Record<string, unknown>;
}

export interface CheckRow {
  check: string;
  status: string;
  error_code: string | null;
  detail: string | null;
}

export interface ReportDetails {
  checks: CheckRow[];
  extracted_name: string;
  doc_type: string | null;
  doc_expiry: string | null;
  doc_address: {
    city: string | null;
    country: string | null;
    line1: string | null;
    postal_code: string | null;
    state: string | null;
  } | null;
}

export interface SessionDetails {
  id: string;
  status: string;
  type: string;
  customer: string | null;
  last_verification_report: string | null;
  last_error_code: string | null;
  last_error_reason: string | null;
  created: number;
  require_matching_selfie: boolean;
  allowed_types: string[];
  session_age_hours: number;
}

export interface CustomerDetails {
  id: string;
  email: string | null;
  name: string | null;
  phone: string | null;
  stripe_created_at: string;
  address: {
    city: string | null;
    country: string | null;
    line1: string | null;
    line2: string | null;
    postal_code: string | null;
    state: string | null;
  } | null;
}

export interface PriorSession {
  session_id: string;
  status: string;
  type: string;
  created_at: string;
  last_error_code: string | null;
}
