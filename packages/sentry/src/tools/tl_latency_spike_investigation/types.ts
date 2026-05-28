import type { LatencySpikeInvestigationParams } from "./schema.js";

export type { LatencySpikeInvestigationParams };

export interface WidgetQuery {
  conditions: string;
  fields: string[];
  aggregates: string[];
  groupby: string[];
  name: string;
}

export interface DashboardWidget {
  id: string;
  title: string;
  displayType: string;
  queries: WidgetQuery[];
}

export interface DashboardResponse {
  id: string;
  title: string;
  dateCreated: string;
  createdBy: {
    id: string;
    name: string;
  };
  widgets: DashboardWidget[];
}

export interface DashboardContext {
  id: string;
  title: string;
  dateCreated: string;
  createdBy: string;
  widgets: DashboardWidget[];
}

export interface ProjectResult {
  id: string;
  slug: string;
  name: string;
  platform: string;
  status: string;
}

export interface DiscoverQueryResult {
  id: string;
  name: string;
  query: string;
  fields: string[];
  aggregates: string[];
  groupby: string[];
  projects: number[];
  dateCreated: string;
  dateUpdated: string;
}

export interface DiscoverQueryDetail extends DiscoverQueryResult {
  orderby: string;
  environment: string[];
}
