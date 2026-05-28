import type { AdvisorBriefParams } from "./schema.js";

export type { AdvisorBriefParams };

export interface ProjectInfo {
  id: string;
  ref: string;
  name: string;
  status: string;
  region: string;
  organization_id: string;
  created_at: string;
  db_version: string;
}

export interface AdvisorItem {
  name: string;
  title: string;
  detail: string;
  remediation: string;
  severity: string;
  categories: string[];
  cache_key: string;
  metadata: Record<string, unknown>;
}

export interface TaggedAdvisorItem extends AdvisorItem {
  advisor_type: "performance" | "security";
  env: "primary" | "compare";
}

export type AdvisorRawResponse =
  | AdvisorItem[]
  | { data: AdvisorItem[] }
  | { lints: AdvisorLintItem[] };

export interface AdvisorLintItem {
  name: string;
  title: string;
  level: string;
  facing: string;
  categories: string[];
  description: string;
  detail: string;
  cache_key: string;
  remediation: string;
  metadata: Record<string, unknown>;
}

export interface OutputSections {
  primaryPerfSection: TaggedAdvisorItem[];
  primarySecSection: TaggedAdvisorItem[];
  compareSection: TaggedAdvisorItem[];
  totalCount: number;
  perfCount: number;
  secCount: number;
  diffCount: number;
  highSecCount: number;
}
