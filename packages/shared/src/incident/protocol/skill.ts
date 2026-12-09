// Skill injection — every incident tool ends its output with a machine- and
// human-readable SKILL block telling the reader what was decided, how to read
// the numbers, what to do next (with exact commands), and what it cannot see.

export interface NextAction {
  action: string;
  /** Condition tied to computed values, e.g. "confidence ≥ 0.7 (now 0.86) AND edge 5xx share < 10%". */
  when: string;
  expected_outcome: string;
  /** Exact runnable command (CLI / curl / query). Placeholders are <ANGLE_BRACKETED>. */
  command: string;
}

export interface Skill {
  intent: string;
  how_to_read: string;
  next_actions: NextAction[];
  caveats: string[];
}

/**
 * Render a Skill as a fenced markdown block (survives any MCP host that shows text only).
 * @param skill the skill block
 * @returns markdown starting with "## SKILL"
 */
export function renderSkill(skill: Skill): string {
  const lines = [
    "## SKILL",
    `**intent:** ${skill.intent}`,
    `**how_to_read:** ${skill.how_to_read}`,
    "**next_actions:**",
  ];
  skill.next_actions.forEach((a, i) => {
    lines.push(`${i + 1}. ${a.action}`);
    lines.push(`   - when: ${a.when}`);
    lines.push(`   - expected_outcome: ${a.expected_outcome}`);
    lines.push("   - command:");
    lines.push("     ```sh");
    lines.push(`     ${a.command.replace(/\n/g, "\n     ")}`);
    lines.push("     ```");
  });
  lines.push("**caveats:**");
  for (const c of skill.caveats) lines.push(`- ${c}`);
  return lines.join("\n");
}

/**
 * Attach a skill to a tool result: the rendered markdown is appended to `content`
 * (after token-budget trimming, so it is never cut) and the structured block is
 * exposed as `skill` for programmatic callers.
 * @param result the tool result
 * @param skill the skill block
 * @returns a new result (input is not mutated)
 */
export function withSkill<T extends { content: string }>(result: T, skill: Skill): T & { skill: Skill } {
  return { ...result, content: `${result.content}\n\n${renderSkill(skill)}`, skill };
}

/**
 * Shell-quote a value for single-quoted embedding in a command line.
 */
export function shq(v: string): string {
  return `'${v.replace(/'/g, `'"'"'`)}'`;
}
