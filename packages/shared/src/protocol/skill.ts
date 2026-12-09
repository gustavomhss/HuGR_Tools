// Skill injection: each tool ships SKILL.md (human/agent playbook) plus a
// machine copy of its rules (SkillSpec). The envelope carries only the rules
// relevant to this verdict/tags so the calling agent knows how to act.

import type { SkillInjection } from "./types.js";

export interface SkillSpec {
  name: string;
  version: string;
  /** Repo-relative path of the SKILL.md this spec mirrors. */
  path: string;
  /** Rules always injected. */
  always: string[];
  /** Rules injected when decision.verdict matches. */
  byVerdict: Record<string, string[]>;
  /** Rules injected when a tag (root cause, finding type, degraded source) is present. */
  byTag: Record<string, string[]>;
  /** How to read the numbers. */
  interpret: string[];
}

export function injectSkill(spec: SkillSpec, verdict: string, tags: string[]): SkillInjection {
  const rules = [...spec.always, ...(spec.byVerdict[verdict] ?? [])];
  for (const t of new Set(tags)) rules.push(...(spec.byTag[t] ?? []));
  return { skill: spec.name, version: spec.version, path: spec.path, rules: [...new Set(rules)], interpret: spec.interpret };
}

/** Every rule string in a spec (used by tests to keep SKILL.md and the spec in sync). */
export function allSkillRules(spec: SkillSpec): string[] {
  return [...spec.always, ...Object.values(spec.byVerdict).flat(), ...Object.values(spec.byTag).flat(), ...spec.interpret];
}
