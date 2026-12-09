// Internal types for aws_iam_policy_overprivilege_scan.

export type FindingType =
  | "full_admin"
  | "action_wildcard"
  | "service_wildcard"
  | "partial_wildcard"
  | "resource_wildcard"
  | "not_action"
  | "not_resource"
  | "privilege_escalation";

export const WILDCARD_TYPES: FindingType[] = ["full_admin", "action_wildcard", "service_wildcard", "partial_wildcard", "resource_wildcard", "not_action", "not_resource"];

export type Sev = "critical" | "high" | "medium" | "low";

export interface Grant {
  actions: string[];
  notActions: string[] | null;
  resources: string[];
  notResources: boolean;
  conditioned: boolean;
  sid: string | null;
  /** Statement index in the document. */
  idx: number;
}

export interface StatementFinding {
  type: FindingType;
  severity: Sev;
  weight: number;
  detail: string;
  sid: string | null;
  /** Statement index (-1 = combination across statements). */
  stmt: number;
  actions: string[];
  conditioned: boolean;
}

export interface PolicyDoc {
  kind: "managed" | "inline";
  id: string; // ARN for managed, "<principalArn>#inline:<name>" for inline
  name: string;
  defaultVersionCreated: string | null;
  grants: Grant[];
  findings: StatementFinding[];
  principals: { users: string[]; roles: string[]; groups: string[] };
}

export interface PolicyReport {
  id: string;
  name: string;
  kind: "managed" | "inline";
  weight: number;
  severity: Sev;
  findings: StatementFinding[];
  principals: { users: number; roles: number; groups: number; arns: string[] };
  reachable_services: string[];
  blast_radius_usd: number;
  expected_annual_loss_usd: number;
  wildcard_since: string | null;
  access_advisor: { granted: number; used: string[]; unused: string[]; unused_count: number; status: "ok" | "failed" } | null;
}

export interface PrincipalEscalation {
  principal: string;
  paths: string[];
  via_policies: string[];
}

export interface IamScanFindings {
  policies: PolicyReport[];
  cross_policy_escalations: PrincipalEscalation[];
  scanned: { managed: number; inline: number; principals_inline_scanned: number };
}
