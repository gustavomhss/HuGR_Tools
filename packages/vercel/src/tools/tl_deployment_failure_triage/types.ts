import type { DeploymentFailureTriageParams } from "./schema.js";

export type { DeploymentFailureTriageParams };

/** Flattened deployment detail extracted from c2 response (t2 output) */
export interface DeploymentDetail {
  id: string;
  url: string;
  state: string;
  name: string;
  createdAt: number;
  errorCode: string | null;
  errorMessage: string | null;
  errorStep: string | null;
  errorLink: string | null;
  target: string | null;
  commitSha: string | null;
  commitMessage: string | null;
  commitRef: string | null;
  repo: string | null;
}

/** Transformed check item from c3 response (t3 output) */
export interface CheckItem {
  id: string;
  name: string;
  status: string;
  conclusion: string;
  completedAt: number;
  summary: string;
}

/** Transformed alias item from c4 response (t4 output) */
export interface AliasItem {
  id: string;
  alias: string;
  deploymentId: string;
  createdAt: number;
}

/** Assembled triage report (t5 output) */
export interface TriageReport {
  deployment: DeploymentDetail;
  failed_checks: CheckItem[];
  all_checks_count: number;
  failed_checks_count: number;
  production_aliases: AliasItem[];
  alias_count: number;
  rollback_target_alias: string | null;
  rollback_target_deployment_id: string | null;
}
