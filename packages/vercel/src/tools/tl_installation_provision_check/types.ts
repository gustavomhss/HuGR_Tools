import type { InstallationProvisionCheckParams } from "./schema.js";

export type { InstallationProvisionCheckParams };

export interface InstallationMeta {
  id: string;
  integrationConfigurationId: string;
  teamId: string;
  slug: string;
  billingStatus: string;
  ownerId: string;
  createdAt: string;
}

export interface InstallationResource {
  id: string;
  name: string;
  status: string;
  type: string;
  createdAt: string;
}

export interface SiblingInstallationItem {
  id: string;
  integrationConfigurationId: string;
  slug: string;
  teamId: string;
  billingStatus: string;
}

export interface ProvisionVerdict {
  isDuplicate: boolean;
  isBillingActive: boolean;
  canProvision: boolean;
  verdict: "READY" | "BLOCKED_DUPLICATE" | "BLOCKED_BILLING";
  activeResourceCount: number;
}
