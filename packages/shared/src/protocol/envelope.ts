// Envelope assembly + rendering (headline + fenced JSON) with a hard size cap
// that trims findings/next_actions instead of producing broken JSON.

import type { DegradedTracker } from "./degraded.js";
import type { Decision, HugrEnvelope, Impact, Join, MemoryBlock, NextAction, Onset, SkillInjection } from "./types.js";

export interface EnvelopeParts<TFindings> {
  tool: string;
  nowMs: number;
  scope: Record<string, string | number | null>;
  decision: Decision;
  onset: Onset;
  join: Omit<Join, "sources">;
  memory: MemoryBlock;
  impact: Impact;
  next_actions: NextAction[];
  skill: SkillInjection;
  findings: TFindings;
  tracker: DegradedTracker;
}

export function buildEnvelope<TFindings>(p: EnvelopeParts<TFindings>): HugrEnvelope<TFindings> {
  return {
    protocol: "hugr/1",
    tool: p.tool,
    generated_at: new Date(p.nowMs).toISOString(),
    scope: p.scope,
    decision: p.decision,
    onset: p.onset,
    join: { ...p.join, sources: p.tracker.sources },
    memory: p.memory,
    impact: p.impact,
    next_actions: p.next_actions.map((a, i) => ({ ...a, rank: i + 1 })),
    degraded: p.tracker.entries,
    skill: p.skill,
    findings: p.findings,
  };
}

/** Default output cap ≈ 5k tokens (matches TOKEN_BUDGET_HARD_LIMIT × 4 chars). */
export const DEFAULT_MAX_CHARS = 20_000;

/**
 * Render: a short markdown header for humans, then the full envelope as JSON.
 * If the JSON exceeds maxChars, array fields inside `findings` are halved
 * repeatedly (then next_actions/affected_resources) and `truncated` is set.
 */
export function renderEnvelope<T>(env: HugrEnvelope<T>, maxChars = DEFAULT_MAX_CHARS): string {
  const working = structuredClone(env) as HugrEnvelope<unknown>;
  let json = JSON.stringify(working, null, 1);
  let guard = 0;
  while (json.length > maxChars && guard++ < 40) {
    working.truncated = true;
    if (!shrinkLargestArray(working.findings) && !shrinkLargestArray(working as unknown as Record<string, unknown>)) break;
    json = JSON.stringify(working, null, 1);
  }
  const d = env.decision;
  const header = [
    `## ${env.tool} — ${d.headline}`,
    `verdict=${d.verdict} | score=${d.score} | confidence=${d.confidence} | degraded=${env.degraded.length}` +
      (env.onset.detected ? ` | onset=${env.onset.first_breach_at}` : ""),
    "",
  ].join("\n");
  return `${header}\`\`\`json\n${json}\n\`\`\``;
}

function shrinkLargestArray(obj: unknown): boolean {
  if (!obj || typeof obj !== "object") return false;
  let best: { holder: Record<string, unknown>; key: string; len: number } | null = null;
  const visit = (o: unknown, depth: number) => {
    if (!o || typeof o !== "object" || depth > 4) return;
    for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
      if (Array.isArray(v) && v.length > 1 && (!best || v.length > best.len)) best = { holder: o as Record<string, unknown>, key: k, len: v.length };
      else if (v && typeof v === "object" && !Array.isArray(v)) visit(v, depth + 1);
    }
  };
  visit(obj, 0);
  if (!best) return false;
  const b = best as { holder: Record<string, unknown>; key: string; len: number };
  b.holder[b.key] = (b.holder[b.key] as unknown[]).slice(0, Math.ceil(b.len / 2));
  return true;
}

export function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}
export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
