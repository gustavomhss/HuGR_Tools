import type { SslPolicyCheckParams } from "./schema.js";

export type { SslPolicyCheckParams };

export interface SslEnforcementResponse {
  enforced?: boolean | null;
}

export interface ComplianceState {
  mode: string;
  status: string;
  label: string;
}
