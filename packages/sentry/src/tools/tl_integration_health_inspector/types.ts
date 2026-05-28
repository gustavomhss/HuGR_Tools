import type { IntegrationHealthInspectorParams } from "./schema.js";

export type { IntegrationHealthInspectorParams };

export interface OrgResponse {
  id: string;
  slug: string;
  name: string;
  status: { id: string };
  features: string[];
}

export interface OrgContext {
  slug: string;
  name: string;
  features: string[];
}

export interface IntegrationListItem {
  id: string;
  name: string;
  provider: {
    key: string;
    name: string;
    canAdd: boolean;
    canDisable: boolean;
  };
  status: string;
  dateCreated: string;
}

export interface IntegrationDetail {
  id: string;
  name: string;
  provider: {
    key: string;
    name: string;
    canAdd: boolean;
    canDisable: boolean;
    features?: string[];
  };
  status: string;
  dateCreated: string;
  configData?: Record<string, unknown>;
  externalId?: string;
  gracePeriodEnd?: string | null;
}

export interface EnrichedIntegration {
  id: string;
  name: string;
  provider: {
    key: string;
    name: string;
    canAdd: boolean;
    canDisable: boolean;
    features?: string[];
  };
  status: string;
  dateCreated: string;
  configData?: Record<string, unknown>;
  externalId?: string;
  gracePeriodEnd?: string | null;
}

export interface DiagnosedIntegration extends EnrichedIntegration {
  authState: "healthy" | "degraded" | "unknown";
  recommendation: string;
}
