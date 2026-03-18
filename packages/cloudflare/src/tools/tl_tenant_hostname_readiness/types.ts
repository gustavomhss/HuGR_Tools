import type { TenantHostnameReadinessParams } from "./schema.js";

export type { TenantHostnameReadinessParams };

// ─── API response types ──────────────────────────────────────────

export interface ZonePlanData {
  id: string;
  name: string;
  legacy_id: string;
  is_subscribed: boolean;
}

export interface ZoneApiResult {
  id: string;
  name: string;
  status: string;
  plan: ZonePlanData;
}

export interface ZoneResponse {
  result: ZoneApiResult;
  success: boolean;
}

export interface CustomHostnameSslData {
  status: string;
  type: string;
  method: string;
  validation_records: ValidationRecord[];
}

export interface CustomHostnameListItem {
  id: string;
  hostname: string;
  ssl: CustomHostnameSslData;
  status: string;
  created_at: string;
}

export interface CustomHostnamesResponse {
  result: CustomHostnameListItem[];
  result_info: { count: number; total_count: number };
  success: boolean;
}

export interface FallbackOriginResult {
  origin: string;
  status: string;
  created_at: string;
  updated_at: string;
}

export interface FallbackOriginResponse {
  result: FallbackOriginResult | null;
  success: boolean;
}

export interface ValidationRecord {
  txt_name: string;
  txt_value: string;
  cname: string;
  cname_target: string;
  status: string;
}

export interface OwnershipVerification {
  type: string;
  name: string;
  value: string;
}

export interface CustomHostnameDetailSsl {
  status: string;
  type: string;
  method: string;
  validation_records: ValidationRecord[];
  cert_pack_uuid: string;
}

export interface CustomHostnameDetailResult {
  id: string;
  hostname: string;
  ssl: CustomHostnameDetailSsl;
  ownership_verification: OwnershipVerification | null;
  status: string;
  created_at: string;
}

export interface CustomHostnameDetailResponse {
  result: CustomHostnameDetailResult | null;
  success: boolean;
}

// ─── Domain types (transformation outputs) ──────────────────────

export interface ZonePlanInfo {
  zoneId: string;
  zoneName: string;
  zoneStatus: string;
  planName: string;
  planLegacyId: string;
  planSupportsCustomHostnames: boolean;
}

export interface ConflictInfo {
  conflictDetected: boolean;
  existingHostnameId: string | null;
  existingHostnameStatus: string | null;
  existingSslStatus: string | null;
}

export interface FallbackOriginInfo {
  fallbackOriginConfigured: boolean;
  fallbackOrigin: string | null;
  fallbackOriginStatus: string | null;
}

export interface SslValidationInfo {
  sslStatus: string;
  sslMethod: string;
  validationRecords: ValidationRecord[];
  ownershipVerification: OwnershipVerification | null;
}

// ─── Output row types ────────────────────────────────────────────

export interface SslValidationRow {
  record_type: string;
  name: string;
  value: string;
  status: string;
}
