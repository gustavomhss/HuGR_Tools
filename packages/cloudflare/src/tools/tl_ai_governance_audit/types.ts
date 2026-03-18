import type { AiGovernanceAuditParams } from "./schema.js";

export type { AiGovernanceAuditParams };

// ─── API response types ──────────────────────────────────────────

export interface McpPortalSummary {
  id: string;
  name: string;
  created_at: string;
  updated_at: string;
}

export interface McpServer {
  id: string;
  name: string;
  url: string;
}

export interface McpPortalDetail {
  id: string;
  name: string;
  servers: McpServer[];
  access_application_id: string | null;
  policies: string[];
  created_at: string;
  updated_at: string;
}

export interface AccessApplication {
  id: string;
  name: string;
  domain: string;
  type: string;
  allowed_idps: string[];
  policies: Array<{ id: string; name: string }>;
}

export interface AccessPolicy {
  id: string;
  name: string;
  decision: string;
  include: Array<{ group?: { id: string } }>;
  exclude: unknown[];
  require: unknown[];
}

export interface AuditLogEvent {
  id: string;
  action: { type: string; result: boolean };
  actor: { id: string; email: string; type: string };
  resource: { id: string; type: string };
  metadata: Record<string, unknown>;
  when: string;
}

// ─── Enriched types ──────────────────────────────────────────────

export interface PortalEnriched extends McpPortalDetail {
  matched_application: AccessApplication | null;
  resolved_policies: AccessPolicy[];
}

export interface DriftFinding {
  portal_id: string;
  portal_name: string;
  added_servers: Array<{ id: string; name: string }>;
  removed_servers: string[];
  severity: "UNAUTHORIZED_ADDITION" | "MISSING_SERVER";
}

export interface GovernanceReport {
  portal_count: number;
  total_servers: number;
  drift_count: number;
  unauthorized_additions: DriftFinding[];
  missing_servers: DriftFinding[];
  portals_without_app: number;
  portals_without_policies: number;
  portals: PortalEnriched[];
  drift_findings: DriftFinding[];
  audit_timeline: AuditLogEvent[];
}

