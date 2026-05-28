import type { LogDrainHealthCheckParams } from "./schema.js";

export type { LogDrainHealthCheckParams };

export interface DrainListItem {
  id: string;
  url: string;
  sources: string[] | null;
  status: string;
  createdAt: number;
  teamId: string;
}

export interface LogDrainDetail {
  id: string;
  url: string;
  sources: string[] | null;
  status: string;
  createdAt: number;
  teamId: string;
  projectIds: string[] | null;
  environments: string[] | null;
  headers: Record<string, string> | null;
  integrationConfigurationId: string | null;
}

export interface FleetContext {
  totalDrains: number | null;
  enabledDrains: number | null;
  disabledDrains: number | null;
  drainPresentInFleet: boolean | null;
  unavailable?: true;
}

export interface HealthVerdict {
  verdict: "HEALTHY" | "DISABLED" | "UNKNOWN";
  ageInDays: number;
  sourceWarning: boolean;
  environmentsWarning: boolean;
}
