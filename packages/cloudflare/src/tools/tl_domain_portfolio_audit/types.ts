import type { DomainPortfolioAuditParams } from "./schema.js";

export type { DomainPortfolioAuditParams };

// ─── API response shapes ─────────────────────────────────────────

export interface TransferIn {
  status: string;
  unlock_domain: boolean;
  disable_privacy: boolean;
  enter_auth_code: string;
  approve_transfer: boolean;
  accept_foa: boolean;
}

export interface RegistrantContact {
  id: string;
  email: string;
  first_name: string;
  last_name: string;
  organization: string;
}

export interface RegistrarDomainResult {
  id: string;
  name: string;
  status: string;
  locked: boolean;
  created_at: string;
  expires_at: string;
  auto_renew: boolean;
  updated_at: string;
  transfer_in: TransferIn | null;
  registrant_contact: RegistrantContact | null;
}

export interface ZoneResult {
  id: string;
  name: string;
  status: string;
  account: { id: string; name: string };
  plan: { id: string; name: string; price: number };
  created_on: string;
  name_servers: string[];
}

// ─── Transformation intermediate types ──────────────────────────

export interface EnrichedDomain extends RegistrarDomainResult {
  detail_available: boolean;
}

export interface CrossReferencedDomain extends EnrichedDomain {
  has_active_zone: boolean;
  zone_status: string | null;
  zone_id: string | null;
  is_orphaned: boolean;
}

export interface AnalyzedDomain extends CrossReferencedDomain {
  days_until_expiry: number | null;
  transfer_status: string;
  whois_compliant: boolean;
  transfer_blockers: string[];
  has_transfer_blockers: boolean;
  expiry_risk: boolean;
  auto_renewal_disabled: boolean;
}

// ─── Summary and output row types ────────────────────────────────

export interface PortfolioSummary {
  total_domains: number;
  orphaned_count: number;
  estimated_cost_savings: string;
  transfer_in_progress_count: number;
  blocked_count: number;
  compliant_count: number;
  expiry_risk_count: number;
  auto_renewal_disabled_count: number;
  healthy_count: number;
}