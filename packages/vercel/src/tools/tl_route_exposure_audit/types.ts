import type { RouteExposureAuditParams } from "./schema.js";

export type { RouteExposureAuditParams };

// c1 response: project summary from list
export interface ProjectSummary {
  id: string;
  name: string;
  framework: string | null;
  live: boolean;
  updatedAt: number;
}

// c2 response: project detail with latest deployments
export interface ProjectDetail {
  id: string;
  name: string;
  framework: string | null;
  live: boolean;
  latestDeployments: Array<{ id: string; url: string; state: string }>;
}

// c3 response: individual route entry
export interface ProjectRouteItem {
  id: string;
  projectId: string;
  src: string;
  dest: string | null;
  type: string;
  headers: Record<string, string> | null;
  methods: string[] | null;
  status: number | null;
}

// Enriched project after joining c1 + c2 + c3
export interface EnrichedProject {
  id: string;
  name: string;
  framework: string | null;
  live: boolean;
  latestDeploymentUrl: string | null;
  routes: ProjectRouteItem[];
}

// Flattened route record with auth classification (t5 output)
export interface ClassifiedRoute {
  projectId: string;
  projectName: string;
  projectFramework: string | null;
  latestDeploymentUrl: string | null;
  routeId: string;
  src: string;
  dest: string | null;
  type: string;
  headers: Record<string, string>;
  methods: string[];
  status: number | null;
  authStatus: "AUTH_ENFORCED" | "EXPOSED";
}

// Aggregate counts (t6 output)
export interface AuditSummary {
  totalProjectsScanned: number;
  totalRoutesAudited: number;
  exposedRouteCount: number;
  authEnforcedRouteCount: number;
}
