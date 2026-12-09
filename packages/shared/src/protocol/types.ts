// HuGR Tool Protocol v1 — envelope types shared by every composite tool.
// A composite tool answers with: Decision (numbers) + Onset + Join + Memory +
// Impact + next_actions + degraded + skill injection + findings.

export type Severity = "critical" | "high" | "medium" | "low" | "info";

export type DegradedCode =
  | "access_denied"
  | "throttled"
  | "not_configured"
  | "not_found"
  | "timeout"
  | "upstream_error"
  | "partial_data"
  | "store_error";

export interface Decision {
  /** Machine verdict, e.g. "impaired", "overly_permissive", "inconclusive". */
  verdict: string;
  /** One-line human headline with the numbers in it. */
  headline: string;
  /** 0..100. Meaning is tool-specific and documented in `score_semantics`. */
  score: number;
  score_semantics: string;
  /** 0..1 — already lowered for every degraded source. */
  confidence: number;
  counts: Record<string, number>;
  rationale: string[];
}

export interface Onset {
  detected: boolean;
  first_breach_at: string | null;
  last_breach_at: string | null;
  ongoing: boolean;
  duration_minutes: number | null;
  signal: string | null;
  source: string | null;
  /** How the onset was derived (threshold run, AWS ImpairedSince, policy version CreateDate, first-seen memory …). */
  method: string;
}

export interface SourceStatus {
  source: string;
  status: "ok" | "degraded" | "skipped";
  records: number;
  latency_ms?: number;
}

export interface JoinEdge {
  left: string;
  right: string;
  key: string;
  matched: number;
  unmatched: number;
  status: "joined" | "partial" | "skipped";
}

export interface Correlation {
  signals: string[];
  relation: string;
  detail: string;
}

export interface Join {
  keys: string[];
  sources: SourceStatus[];
  edges: JoinEdge[];
  correlations: Correlation[];
}

export interface MemoryBlock {
  key: string;
  store: string;
  previous_run_at: string | null;
  runs_seen: number;
  trend: "first_run" | "improving" | "worsening" | "stable" | "unknown";
  deltas: Record<string, number>;
  baseline: Record<string, number> | null;
  new_items: string[];
  resolved_items: string[];
  persisted: boolean;
}

export interface CostModel {
  name: string;
  assumptions: string[];
  parameters: Record<string, number>;
}

export interface Impact {
  summary: string;
  affected_count: number;
  affected_resources: string[];
  blast_radius: Record<string, number | string | boolean>;
  estimated_cost_usd: number | null;
  cost_model: CostModel | null;
}

export interface NextAction {
  rank: number;
  priority: Severity;
  action: string;
  why: string;
  /** Exact CLI command (never executed by the tool — the tool is read-only). */
  command: string;
  api_call: string;
  mutating: boolean;
  /** Score expected after this action (residual), when the tool can compute it. */
  expected_score_after?: number;
}

export interface DegradedEntry {
  source: string;
  code: DegradedCode;
  reason: string;
  impact: string;
  confidence_penalty: number;
}

export interface SkillInjection {
  skill: string;
  version: string;
  path: string;
  rules: string[];
  interpret: string[];
}

export interface HugrEnvelope<TFindings = unknown> {
  protocol: "hugr/1";
  tool: string;
  generated_at: string;
  scope: Record<string, string | number | null>;
  decision: Decision;
  onset: Onset;
  join: Join;
  memory: MemoryBlock;
  impact: Impact;
  next_actions: NextAction[];
  degraded: DegradedEntry[];
  skill: SkillInjection;
  findings: TFindings;
  truncated?: boolean;
}
