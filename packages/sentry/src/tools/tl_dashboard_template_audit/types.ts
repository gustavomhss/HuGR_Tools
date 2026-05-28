import type { DashboardTemplateAuditParams } from "./schema.js";

export type { DashboardTemplateAuditParams };

// ─── API Response Types ───────────────────────────────────────────

export interface DashboardListItem {
  id: string;
  title: string;
  dateCreated: string;
  createdBy?: { id: string; name: string; email: string };
  widgets: unknown[];
}

export interface WidgetQueryData {
  id: string;
  name: string;
  fields: string[];
  aggregates: string[];
  columns: string[];
  conditions: string;
  orderby: string;
}

export interface WidgetData {
  id: string;
  title: string;
  displayType: string;
  interval: string;
  queries: WidgetQueryData[];
}

export interface DashboardDetail {
  id: string;
  title: string;
  dateCreated: string;
  createdBy?: { id: string; name: string; email: string };
  widgets: WidgetData[];
}

export interface ProjectItem {
  id: string;
  slug: string;
  name: string;
  platform?: string;
  status: string;
  dateCreated: string;
}

export interface DiscoverQueryItem {
  id: string;
  name: string;
  query: string;
  fields: string[];
  dateCreated: string;
  projects: number[];
}

// ─── Transformation Output Types ─────────────────────────────────

export interface MatchedDashboard {
  id: string;
  title: string;
  dateCreated: string;
  createdBy: string;
}

export interface ExtractedWidgetQuery {
  name: string;
  fields: string[];
  aggregates: string[];
  columns: string[];
  conditions: string;
  orderby: string;
}

export interface ExtractedWidget {
  title: string;
  displayType: string;
  interval: string;
  queryCount: number;
  queries: ExtractedWidgetQuery[];
}

export interface ExtractedTemplateDetail {
  template_meta: {
    id: string;
    title: string;
    dateCreated: string;
    createdBy: string;
  };
  widgets: ExtractedWidget[];
  widgetCount: number;
}

export interface ProjectInfo {
  id: string;
  name: string;
  slug: string;
  platform: string;
  status: string;
}

export interface ProjectRegistry {
  projectMap: Map<string, { name: string; slug: string; platform: string }>;
  filtered_projects: ProjectInfo[];
}

export interface RelatedQuery {
  id: string;
  name: string;
  query: string;
  fields: string[];
  resolvedProjects: string[];
}
