import type { MonitorEnvCoverageParams } from "./schema.js";

export type { MonitorEnvCoverageParams };

// c1 response item
export interface EnvironmentItem {
  id: string;
  name: string;
  isHidden: boolean;
}

// Embedded project reference on Monitor
export interface MonitorProject {
  id: string;
  slug: string;
  name: string;
}

// c2 response item — Monitor LIST
export interface MonitorListItem {
  id: string;
  slug: string;
  name: string;
  status: string;
  lastCheckIn: string;
  project: MonitorProject;
}

// c3 response — Monitor GET_ONE
export interface MonitorDetail {
  id: string;
  slug: string;
  name: string;
  status: string;
  schedule: { type: string; value: string };
  project: MonitorProject;
}

// c4 response item — Monitor environments LIST
export interface MonitorEnvironmentItem {
  name: string;
  status: string;
  lastCheckIn: string;
  nextCheckIn: string;
  isMissing: boolean;
}

// Enriched monitor after t3 (c3+c4 per-monitor iteration)
export interface MonitorWithEnvs extends MonitorListItem {
  currentEnvironments: string[];
  enrichmentFailed: boolean;
}
