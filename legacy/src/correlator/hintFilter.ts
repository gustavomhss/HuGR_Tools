// SS-014: INV-S008 hint word filter
// Server MUST NEVER draw conclusions — only factual hints.
// Rejects hints containing forbidden phrases.

import { CONCLUSION_FILTER_WORDS } from "../constants.js";

const pattern = new RegExp(
  CONCLUSION_FILTER_WORDS.map((w) => {
    const escaped = w.replace(/\s+/g, "\\s+");
    // Add word boundaries to prevent matching inside other words
    // e.g., "fault" should not match "Default"
    return `\\b${escaped}\\b`;
  }).join("|"),
  "i",
);

export function validateHint(hint: string): void {
  if (pattern.test(hint)) {
    const match = hint.match(pattern)?.[0];
    throw new Error(
      `INV-S008 violation: hint contains forbidden phrase "${match}". ` +
        `Rewrite to state facts only, not conclusions.`,
    );
  }
}

export function validateHints(hints: string[]): void {
  for (const hint of hints) {
    validateHint(hint);
  }
}

export function containsConclusion(text: string): boolean {
  return pattern.test(text);
}
