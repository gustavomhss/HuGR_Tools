// withSkill — injects a SKILL block (intent / how_to_read / next_actions / caveats)
// into a tool result, both in the structured payload and as a fenced block in content.
import type { IncidentResult } from "./types.js";

export type Priority = "P0" | "P1" | "P2" | "P3";

export interface NextAction {
  /** Human-readable condition, evaluated against this result's numbers. */
  when: string;
  /** Whether the `when` condition is true for THIS result. */
  triggered: boolean;
  priority: Priority;
  /** Imperative, specific instruction. */
  action: string;
  /** Optional machine-usable parameters (ids, tool to call next, args). */
  params?: Record<string, unknown>;
}

export interface SkillBlock {
  intent: string;
  how_to_read: string[];
  next_actions: NextAction[];
  caveats: string[];
}

const PRIORITY_ORDER: Record<Priority, number> = { P0: 0, P1: 1, P2: 2, P3: 3 };

/** Sort actions: triggered first, then by priority. */
export function orderActions(actions: NextAction[]): NextAction[] {
  return [...actions].sort(
    (a, b) => Number(b.triggered) - Number(a.triggered) || PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority],
  );
}

export function renderSkill(skill: SkillBlock): string {
  const lines: string[] = ["<skill>", `intent: ${skill.intent}`, "how_to_read:"];
  for (const h of skill.how_to_read) lines.push(`  - ${h}`);
  lines.push("next_actions:");
  for (const a of skill.next_actions) {
    lines.push(`  - [${a.triggered ? "TRIGGERED" : "standby"}] ${a.priority} when ${a.when}`);
    lines.push(`    do: ${a.action}`);
  }
  lines.push("caveats:");
  for (const c of skill.caveats) lines.push(`  - ${c}`);
  lines.push("</skill>");
  return lines.join("\n");
}

/**
 * Wrap a tool result with its SKILL block.
 * @param result - the tool result (structured must be an object)
 * @param skill - intent, how_to_read, next_actions, caveats
 * @returns the same result with `structured.skill` set and the block appended to content
 */
export function withSkill<T extends object>(result: IncidentResult<T>, skill: SkillBlock): IncidentResult<T & { skill: SkillBlock }> {
  const ordered: SkillBlock = { ...skill, next_actions: orderActions(skill.next_actions) };
  return {
    content: `${result.content}\n\n${renderSkill(ordered)}`,
    structured: { ...result.structured, skill: ordered },
  };
}
