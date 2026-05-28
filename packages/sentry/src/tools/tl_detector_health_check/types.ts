import type { DetectorHealthCheckParams } from "./schema.js";

export type { DetectorHealthCheckParams };

export interface DetectorRecord {
  id: string;
  name: string;
  type: string;
  status: string;
  projectId: string;
  dateCreated: string;
  config?: Record<string, unknown>;
}

export interface DetectorListRecord {
  id: string;
  name: string;
  type: string;
  status: string;
  projectId: string;
  dateCreated: string;
}

export interface ProjectRecord {
  id: string;
  slug: string;
  name: string;
  platform: string;
  status: string;
  dateCreated: string;
}

export interface FiringScope {
  scope: "SYSTEMIC" | "ISOLATED";
  verdict: "likely_false_positive" | "likely_regression";
  activeDetectorCount: number;
  distinctProjectCount: number;
  targetDetectorStatus: string;
}

export interface EnrichedDetector {
  id: string;
  name: string;
  type: string;
  status: string;
  projectId: string;
  dateCreated: string;
  projectName: string | null;
  projectSlug: string;
  projectPlatform: string | null;
}

export interface DetectorsByProject {
  projectId: string;
  detectorCount: number;
  detectorNames: string[];
}
