// Zod output schema for the HuGR envelope. Tools compose it with their own
// findings schema in meta.ts (`outputSchema`), and tests validate against it.

import { z } from "zod";

const severity = z.enum(["critical", "high", "medium", "low", "info"]);

export function hugrEnvelopeSchema<T extends z.ZodType>(findings: T) {
  return z.object({
    protocol: z.literal("hugr/1"),
    tool: z.string(),
    generated_at: z.string(),
    scope: z.record(z.string(), z.union([z.string(), z.number(), z.null()])),
    decision: z.object({
      verdict: z.string(),
      headline: z.string(),
      score: z.number().min(0).max(100),
      score_semantics: z.string(),
      confidence: z.number().min(0).max(1),
      counts: z.record(z.string(), z.number()),
      rationale: z.array(z.string()),
    }),
    onset: z.object({
      detected: z.boolean(),
      first_breach_at: z.string().nullable(),
      last_breach_at: z.string().nullable(),
      ongoing: z.boolean(),
      duration_minutes: z.number().nullable(),
      signal: z.string().nullable(),
      source: z.string().nullable(),
      method: z.string(),
    }),
    join: z.object({
      keys: z.array(z.string()),
      sources: z.array(z.object({ source: z.string(), status: z.enum(["ok", "degraded", "skipped"]), records: z.number(), latency_ms: z.number().optional() })),
      edges: z.array(z.object({ left: z.string(), right: z.string(), key: z.string(), matched: z.number(), unmatched: z.number(), status: z.enum(["joined", "partial", "skipped"]) })),
      correlations: z.array(z.object({ signals: z.array(z.string()), relation: z.string(), detail: z.string() })),
    }),
    memory: z.object({
      key: z.string(),
      store: z.string(),
      previous_run_at: z.string().nullable(),
      runs_seen: z.number(),
      trend: z.enum(["first_run", "improving", "worsening", "stable", "unknown"]),
      deltas: z.record(z.string(), z.number()),
      baseline: z.record(z.string(), z.number()).nullable(),
      new_items: z.array(z.string()),
      resolved_items: z.array(z.string()),
      persisted: z.boolean(),
    }),
    impact: z.object({
      summary: z.string(),
      affected_count: z.number(),
      affected_resources: z.array(z.string()),
      blast_radius: z.record(z.string(), z.union([z.number(), z.string(), z.boolean()])),
      estimated_cost_usd: z.number().nullable(),
      cost_model: z.object({ name: z.string(), assumptions: z.array(z.string()), parameters: z.record(z.string(), z.number()) }).nullable(),
    }),
    next_actions: z.array(
      z.object({
        rank: z.number(),
        priority: severity,
        action: z.string(),
        why: z.string(),
        command: z.string(),
        api_call: z.string(),
        mutating: z.boolean(),
        expected_score_after: z.number().optional(),
      }),
    ),
    degraded: z.array(
      z.object({
        source: z.string(),
        code: z.enum(["access_denied", "throttled", "not_configured", "not_found", "timeout", "upstream_error", "partial_data", "store_error"]),
        reason: z.string(),
        impact: z.string(),
        confidence_penalty: z.number(),
      }),
    ),
    skill: z.object({ skill: z.string(), version: z.string(), path: z.string(), rules: z.array(z.string()), interpret: z.array(z.string()) }),
    findings: findings,
    truncated: z.boolean().optional(),
  });
}

/** Parse the fenced JSON envelope out of a rendered ToolResult.content. */
export function extractEnvelope(content: string): unknown {
  const m = content.match(/```json\n([\s\S]*)\n```\s*$/);
  if (!m) throw new Error("no HuGR envelope in content");
  return JSON.parse(m[1]!);
}
