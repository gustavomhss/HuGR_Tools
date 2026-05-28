import type { LogDrainConfigPreflightParams } from "./schema.js";

export type { LogDrainConfigPreflightParams };

export interface DrainItem {
  id: string;
  url: string;
  sources: string[];
  status: string;
  teamId: string;
  createdAt: number;
  integrationConfigurationId: string | null;
}

export interface IntegrationItem {
  id: string;
  slug: string;
  teamId: string;
  source: string;
  createdAt: number;
}

export interface ConflictCheck {
  hasDuplicate: boolean;
  conflictingDrainIds: string[];
  recommendedIntegrationId: string | null;
}

export interface PostCreationState {
  id: string;
  url: string;
  sources: string[];
  status: string;
  integrationConfigurationId: string | null;
  createdAt: string;
}
