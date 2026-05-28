import type { IntegrationAccessInventoryParams } from "./schema.js";

export type { IntegrationAccessInventoryParams };

export interface IntegrationConfig {
  id: string;
  slug: string;
  source: string;
  teamId: string;
  createdAt: number;
}

export interface InstallationRecord {
  id: string;
  integrationConfigurationId: string;
  teamId: string;
  slug: string;
  billingStatus: string;
}

export interface CorrelatedInventoryItem {
  id: string;
  slug: string;
  source: string;
  teamId: string;
  createdAt: number;
  linkedInstallations: InstallationRecord[];
  hasInstallation: boolean;
  installationCount: number;
  billingStatuses: string;
}
