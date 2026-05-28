import type { BillingPeriodReadinessParams } from "./schema.js";

export type { BillingPeriodReadinessParams };

export interface Installation {
  id: string;
  integrationConfigurationId: string;
  slug: string;
  teamId: string;
  billingStatus: string | null;
}

export interface BillingDetail {
  state: string;
  billingPeriodId: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  items: Array<{ name: string; quantity: number; unitPrice: number }>;
}

export interface InstallationDetail {
  id: string;
  integrationConfigurationId: string;
  slug: string;
  teamId: string;
  billingStatus: string | null;
  createdAt: string;
}

export interface InstallationsResponse {
  installations: Installation[];
  pagination: { count: number; next: string | null };
}

export interface EnrichedInstallation {
  id: string;
  integrationConfigurationId: string;
  slug: string | null;
  teamId: string;
  billingStatus: string | null;
  billingDetail: BillingDetail;
  createdAt: string | null;
  effectiveBillingState: string;
}
