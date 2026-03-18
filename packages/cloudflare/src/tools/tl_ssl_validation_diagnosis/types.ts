import type { SslValidationDiagnosisParams } from "./schema.js";

export type { SslValidationDiagnosisParams };

// ─── API response types ──────────────────────────────────────────

export interface ValidationError {
  message: string;
}

export interface ValidationRecord {
  txt_name: string;
  txt_value: string;
  http_url?: string;
  http_body?: string;
  emails?: string[];
}

export interface CustomHostnameListItem {
  id: string;
  hostname: string;
  ssl: {
    status: string;
    method: string;
    type: string;
    validation_errors: ValidationError[];
    validation_records: Array<{ txt_name: string; txt_value: string }>;
    cert_pack_uuid: string;
  };
  status: string;
  created_at: string;
}

export interface CustomHostnameDetailResult {
  id: string;
  hostname: string;
  ssl: {
    status: string;
    method: string;
    type: string;
    validation_errors: ValidationError[];
    validation_records: ValidationRecord[];
    cert_pack_uuid: string;
    settings?: {
      http2: string;
      tls_1_3: string;
      min_tls_version: string;
      ciphers: string[];
    };
  };
  status: string;
  custom_origin_server?: string;
  custom_origin_sni?: string;
  created_at: string;
}

export interface CustomHostnameListResponse {
  result: CustomHostnameListItem[];
  result_info: { page: number; per_page: number; count: number; total_count: number };
}

export interface CustomHostnameDetailResponse {
  result: CustomHostnameDetailResult;
}

export interface AccountResponse {
  result: {
    id: string;
    name: string;
    type: string;
    settings?: {
      enforce_twofactor?: boolean;
      use_account_custom_ns_by_default?: boolean;
      default_nameservers?: string;
    };
  };
}

// ─── Transformation types ────────────────────────────────────────

export interface PendingHostname {
  id: string;
  hostname: string;
  ssl_status: string;
  ssl_method: string;
  ssl_type: string;
  created_at: string;
}

export interface EnrichedHostname {
  id: string;
  hostname: string;
  ssl_status: string;
  ssl_method: string;
  ssl_type: string;
  validation_errors: ValidationError[];
  validation_records: ValidationRecord[];
  custom_origin_server: string | null;
  ssl_detail_available: boolean;
}

export interface DiagnosedHostname extends EnrichedHostname {
  root_cause: string;
  remediation_action: string;
}

export interface ScopeAssessment {
  total_hostnames: number;
  root_cause_counts: Record<string, number>;
  scope: string;
  systematic_root_cause: string | null;
}

export interface AccountSslSummary {
  account_name: string;
  account_type: string;
  enforce_twofactor: boolean | null;
  use_account_custom_ns_by_default: boolean | null;
  default_nameservers: string | null;
}

// ─── Output row types ────────────────────────────────────────────

export interface HostnameDiagnosisRow {
  hostname: string;
  ssl_status: string;
  method: string;
  root_cause: string;
  validation_error: string;
  remediation_action: string;
}
