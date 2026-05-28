import type { CheckGatedPromotionParams } from "./schema.js";

export type { CheckGatedPromotionParams };

// ─── API Response shapes ─────────────────────────────────────────

export interface DeploymentListItem {
  uid: string;
  id?: string;
  url: string;
  state: string;
  target: string | null;
  projectId: string;
  createdAt: number;
  meta: {
    githubCommitRef?: string;
    githubCommitSha?: string;
    githubCommitMessage?: string;
  };
}

export interface DeploymentDetail {
  id: string;
  url: string;
  state: string;
  target: string | null;
  projectId: string;
  createdAt: number;
  readyAt: number | null;
  buildingAt: number | null;
  meta: {
    githubCommitRef?: string;
    githubCommitSha?: string;
    githubCommitMessage?: string;
    githubCommitAuthorName?: string;
  };
}

export interface CheckItem {
  id: string;
  name: string;
  status: string;
  conclusion: string | null;
  blocking: boolean | null;
  detailsUrl: string | null;
  rerequestable: boolean | null;
  createdAt: number;
  completedAt: number | null;
}

export interface CheckDetail {
  id: string;
  name: string;
  status: string;
  conclusion: string | null;
  blocking: boolean | null;
  detailsUrl: string | null;
  rerequestable: boolean | null;
  output: {
    title?: string | null;
    summary?: string | null;
    text?: string | null;
  } | null;
  createdAt: number;
  completedAt: number | null;
}

export interface AliasItem {
  id: string;
  alias: string;
  deploymentId: string;
  createdAt: number;
}

// ─── Transformation output shapes ───────────────────────────────

export interface DeploymentState {
  id: string;
  url: string;
  state: string;
  target: string;
  createdAt: string;
  readyAt: string | null;
  buildingAt: string | null;
  branch: string;
  commitSha: string;
  commitMessage: string;
  author: string;
}

export interface BlockingCheckItem extends CheckItem {
  output_title: string | null;
  output_summary: string | null;
  output_text: string | null;
  completedAt: number | null;
}

export interface CheckSummary {
  total: number;
  passed: number;
  failed: number;
  running: number;
  skipped: number;
  blocking_list: BlockingCheckItem[];
}

export interface AliasContext {
  current_production_alias: string | null;
  current_production_deployment_id: string | null;
  aliases_on_this_deployment: string[];
  production_already_pointing_here: boolean;
}

export interface PromotionVerdictBlocker {
  type: string;
  detail?: string;
  name?: string;
  status?: string;
  conclusion?: string | null;
  rerequestable?: boolean;
  detailsUrl?: string | null;
  output_summary?: string | null;
}

export interface PromotionVerdict {
  verdict: string;
  overall_ready: boolean;
  deployment_ready: boolean;
  all_checks_passed: boolean;
  blockers: PromotionVerdictBlocker[];
  mode: string;
}
