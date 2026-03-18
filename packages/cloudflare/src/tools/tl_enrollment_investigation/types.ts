import type { EnrollmentInvestigationParams } from "./schema.js";

export type { EnrollmentInvestigationParams };

export interface DeviceRegistration {
  id: string;
  device_id: string;
  user: { id: string; email: string; name: string };
  name: string;
  model: string;
  os: string;
  ip: string;
  key: string;
  created_at: string;
  updated_at: string;
  revoked_at: string | null;
  active?: boolean;
  type?: string | null;
  auth_method?: string | null;
}

export interface AuditLogEntry {
  id: string;
  action: { type: string; result: string };
  actor: { id: string; email: string; ip: string; type: string };
  when: string;
  metadata: Record<string, unknown>;
  resource: { id: string; type: string };
  interface: string;
}

export interface DevicePolicy {
  policy_id: string;
  name: string;
  match: string;
  enabled: boolean;
  service_mode_v2: { mode: string; port: number };
  allowed_to_leave: boolean;
  disable_auto_fallback: boolean;
  precedence: number;
}

export interface RegistrationWithAudit extends DeviceRegistration {
  audit_trail: AuditLogEntry[];
}

export interface ClassifiedRegistration extends RegistrationWithAudit {
  classification: "SUSPICIOUS" | "REQUIRES_REVIEW" | "LEGITIMATE";
  has_active_policy: boolean;
}