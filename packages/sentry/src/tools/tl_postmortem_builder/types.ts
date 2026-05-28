import type { PostmortemBuilderParams } from "./schema.js";

export type { PostmortemBuilderParams };

export interface IncidentResponse {
  id: string;
  identifier: number;
  status: number;
  title: string;
  dateStarted: string;
  dateDetected: string;
  dateClosed: string | null;
  alertRule: {
    id: string;
    name: string;
    aggregate: string;
    timeWindow: number;
  };
}

export interface ActivityEntry {
  id: string;
  type: number;
  dateCreated: string;
  comment: string | null;
  user: {
    id: string;
    name: string;
    email: string;
  } | null;
}

export interface AlertRuleResponse {
  id: string;
  name: string;
  status: number;
  aggregate: string;
  timeWindow: number;
  threshold: number;
  projects: string[];
  dateCreated: string;
}

export interface AlertRuleDetails {
  name: string;
  aggregate: string;
  timeWindow: number | null;
  threshold: number | null;
  projects: string[];
}
