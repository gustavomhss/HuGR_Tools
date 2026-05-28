import type { VendorOffboardPrecheckParams } from "./schema.js";

export type { VendorOffboardPrecheckParams };

export interface IntegrationConfig {
  id: string;
  slug: string;
  teamId: string;
  source: string;
  createdAt: number;
}

export interface LogDrainItem {
  id: string;
  url: string;
  sources: string[];
  status: string;
  teamId?: string;
  createdAt: number;
  integrationConfigurationId: string;
}

export interface InstallationItem {
  id: string;
  integrationConfigurationId: string;
  slug: string;
  teamId: string;
  billingStatus: string;
}

export interface DeletionStep {
  step: number;
  entity: string;
  id: string;
  url?: string;
  slug?: string;
  status?: string;
  billingStatus?: string;
  reason: string;
  evidenceTimestamp: number | null;
}
