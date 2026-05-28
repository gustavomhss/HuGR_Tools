import type { SslCertHealthParams } from "./schema.js";

export type { SslCertHealthParams };

export interface DomainRecord {
  name: string;
  serviceType: string;
  verified: boolean;
  autoRenew: boolean;
  expiresAt: string | null;
  teamId: string;
}

export interface DomainConfigResponse {
  configuredBy: string | null;
  misconfigured: boolean;
  serviceType: string;
  certs: Array<{ id: string; cn: string; expiration: string }>;
}

export interface CertificateResponse {
  id: string;
  cns: string[];
  expiration: string;
  autoRenew: boolean;
  createdAt: string;
}

export interface DomainWithConfig extends DomainRecord {
  config_cert_id: string | null;
  misconfigured: boolean;
}

export interface CertHealthRecord {
  name: string;
  misconfigured: boolean;
  config_cert_id: string | null;
  cert_id: string | null;
  cns: string[];
  expiration: string | null;
  auto_renew: boolean;
  days_until_expiry: number | null;
  health_status: string;
}

export interface HealthSummary {
  expiredCount: number;
  criticalCount: number;
  warningCount: number;
  okCount: number;
  unprovisionedCount: number;
  totalCount: number;
}
