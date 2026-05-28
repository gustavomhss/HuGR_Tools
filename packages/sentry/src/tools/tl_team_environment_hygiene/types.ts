import type { TeamEnvironmentHygieneParams } from "./schema.js";

export type { TeamEnvironmentHygieneParams };

export interface TeamResponse {
  id: string;
  slug: string;
  name: string;
  memberCount: number;
  dateCreated: string;
}

export interface ProjectItem {
  id: string;
  slug: string;
  name: string;
  platform: string;
  status: string;
}

export interface EnvironmentItem {
  id: string;
  name: string;
  isHidden: boolean;
}

export interface AnnotatedEnvironment extends EnvironmentItem {
  isNonStandard: boolean;
}

export interface ProjectEnvEntry {
  id: string;
  slug: string;
  name: string;
  platform: string;
  environments: AnnotatedEnvironment[];
}

export interface PerProjectSummaryRow {
  projectSlug: string;
  projectName: string;
  projectPlatform: string;
  totalEnvCount: number;
  nonStandardEnvNames: string[];
  hiddenEnvNames: string[];
}

export interface HygieneSummary {
  teamName: string;
  teamSlug: string;
  memberCount: number;
  totalProjects: number;
  totalEnvironments: number;
  projectsWithNonStandardEnvs: number;
  nonStandardEnvCount: number;
}

export interface NonStandardEnvRow {
  projectSlug: string;
  projectName: string;
  envName: string;
  isHidden: boolean;
}
