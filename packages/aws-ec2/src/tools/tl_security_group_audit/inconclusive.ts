// Anchor-failure path: DescribeSecurityGroups failed → still return a protocol envelope (never throw).
import type { ToolResult } from "@hugr/kernel/tool";
import { buildEnvelope, injectSkill, memoryKey, recallAndPersist, renderEnvelope, summarizeOnset, type DegradedTracker, type MemoryStore, type SkillSpec } from "@hugr-datadog/shared/protocol";
import type { SecurityGroupAuditResolved } from "./schema.js";
import type { SgAuditFindings } from "./types.js";

export const emptyFindings = (): SgAuditFindings => ({ rules: [], security_groups: [], unused_groups: [], cross_references: [], flow_logs: { coverage: "skipped", log_groups: [], eni_rows: 0 } });

export async function inconclusive(p: SecurityGroupAuditResolved, tracker: DegradedTracker, store: MemoryStore, nowMs: number, region: string, skill: SkillSpec): Promise<ToolResult> {
  const tool = "aws_ec2_security_group_audit";
  const key = memoryKey(tool, undefined, region, p.vpc_id ?? "all");
  let previous = null;
  try {
    previous = await store.get(key);
  } catch {
    /* memory is best-effort here */
  }
  const mem = previous
    ? { key, store: store.kind, previous_run_at: previous.run_at, runs_seen: previous.runs_seen, trend: "unknown" as const, deltas: {}, baseline: previous.baseline, new_items: [], resolved_items: [], persisted: false }
    : (await recallAndPersist({ kind: store.kind, get: async () => null, put: async () => {} }, { tool, key, nowIso: new Date(nowMs).toISOString(), metrics: {}, items: [], primaryMetric: "risk_score", higherIsWorse: true }, tracker)).block;
  const confidence = tracker.confidence(0.1);
  const headline = `INCONCLUSIVE — security groups could not be read (${tracker.entries[0]?.code ?? "error"}); last known risk ${previous?.metrics["risk_score"] ?? "n/a"}`;
  const env = buildEnvelope({
    tool,
    nowMs,
    scope: { account: null, region, vpc_id: p.vpc_id ?? null, groups_audited: 0, next_cursor: null },
    decision: { verdict: "inconclusive", headline, score: 0, score_semantics: "account exposure risk 0-100 (not computed)", confidence, counts: { permissive_rules: 0, groups_audited: 0, last_known_risk: previous?.metrics["risk_score"] ?? -1 }, rationale: tracker.entries.map((e) => `${e.source}: ${e.reason}`) },
    onset: summarizeOnset([], "not computed", nowMs),
    join: { keys: ["GroupId"], edges: [], correlations: [] },
    memory: { ...mem, persisted: false },
    impact: { summary: "unknown — anchor source failed", affected_count: 0, affected_resources: [], blast_radius: {}, estimated_cost_usd: null, cost_model: null },
    next_actions: [{ rank: 1, priority: "high", action: "Grant ec2:DescribeSecurityGroups and ec2:DescribeNetworkInterfaces to the audit principal, then re-run", why: "no rules could be read", command: `aws ec2 describe-security-groups --max-results 5 --region ${region}`, api_call: "ec2:DescribeSecurityGroups", mutating: false }],
    skill: injectSkill(skill, "inconclusive", []),
    findings: emptyFindings(),
    tracker,
  });
  return { content: renderEnvelope(env), hints: [headline] };
}
