import type { DomainRegistrarOpsParams } from "./schema.js";

export type { DomainRegistrarOpsParams };

export interface PortfolioDomain {
  name: string;
  expiresAt: string;
  expiredAt: string | null;
  autoRenew: boolean;
  serviceType: string;
  verified: boolean;
  createdAt?: string;
}

export interface AvailabilityRecord {
  available: boolean;
  domain: string;
  ns: string[];
}

export interface PricedAvailability {
  available: boolean;
  domain: string;
  ns: string[];
  price: number | null;
  period: number | null;
}

export interface ActionPackage {
  domain: string;
  mode: string;
  isOwnedByTeam: boolean;
  canPurchase: boolean;
  canTransfer: boolean;
  recommendation: string;
  availability: PricedAvailability;
  portfolioCount: number;
  portfolioDomains: PortfolioDomain[];
}

export interface RegistrarDomainsResponse {
  domains: PortfolioDomain[];
  pagination: { count: number; next: number | null };
}
