import type { Confidence, DataGap, Fingerprint, JoinStats, Recurrence } from "@hugr-datadog/shared/incident";
import type { BuildDiagnosis } from "./classify.js";

export type Verdict = "PROD_REGRESSION_FROM_DEPLOY" | "INFRA_INCIDENT_NOT_DEPLOY" | "BUILD_FAILURE_BLOCKING_RELEASE" | "BUILD_FAILURE_PREVIEW_ONLY" | "NO_FAILURE";

export interface DeployRef {
  id: string;
  url: string;
  target: string | null;
  state: string;
  created: string;
  ready: string | null;
  sha: string | null;
  branch: string | null;
  message: string | null;
  author: string | null;
}

export interface DeployAttribution {
  deployment: DeployRef;
  /** infra onset − deploy time (s). Positive = errors after deploy. */
  delta_sec: number | null;
  error_before: number;
  error_after: number;
  ratio: number;
  proximity: number;
  score: number;
}

export interface TriageResult {
  tool: "vercel_deployment_failure_triage";
  verdict: Verdict;
  decision: string;
  project: string;
  window: { start: string; end: string; bucket_minutes: number };
  failing: (DeployRef & { build: BuildDiagnosis; failed_checks: Array<{ name: string; conclusion: string | null; blocking: boolean }> }) | null;
  broken_streak: { deployments: number; since: string | null; branch: string | null; commits: number };
  production: { current: DeployRef | null; rollback_target: DeployRef | null };
  onset: { infra_at: string | null; source: string | null; vs_suspect_deploy_sec: number | null; build_broken_since: string | null };
  join: {
    available: boolean;
    sources: string[];
    candidates: DeployAttribution[];
    suspect: DeployAttribution | null;
    /** Datadog app errors × Cloudflare 5xx flags: both → app regression; edge only → origin/network. */
    edge_app_agreement: (JoinStats & { strength: number }) | null;
  };
  impact: {
    error_requests_since_onset: number;
    error_rate_since_onset: number | null;
    degraded_minutes: number;
    ongoing: boolean;
    blocked_commits: number;
    hours_broken: number | null;
  };
  fingerprint: Fingerprint;
  recurrence: Recurrence;
  confidence: Confidence;
  degraded: boolean;
  data_gaps: DataGap[];
}
