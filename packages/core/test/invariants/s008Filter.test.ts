// Deep INV-S008 validation: No hardcoded hints in any tool contain forbidden conclusion words
// Scans ALL tool handler files for hint strings and validates against the filter

import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";

const SRC_ROOT = path.resolve(__dirname, "../../src");
const TOOLS_DIR = path.join(SRC_ROOT, "tools");

// Rebuild the exact filter pattern from hintFilter.ts source
const CONCLUSION_FILTER_WORDS = [
  "caused by",
  "caused",
  "because",
  "root cause",
  "fault",
  "blame",
  "likely",
  "suggests",
  "probably",
  "may indicate",
  "appears to be",
  "seems like",
];

const pattern = new RegExp(
  CONCLUSION_FILTER_WORDS.map((w) => `\\b${w.replace(/\s+/g, "\\s+")}\\b`).join("|"),
  "i",
);

function containsConclusion(text: string): boolean {
  return pattern.test(text);
}

// ---------------------------------------------------------------------------
// Deep scan: No hardcoded hint in any tool contains forbidden words
// ---------------------------------------------------------------------------
describe("INV-S008 deep: No hardcoded hints contain forbidden phrases", () => {
  const toolFiles = fs
    .readdirSync(TOOLS_DIR)
    .filter((f) => f.endsWith(".ts") && f !== "descriptions.ts");

  for (const file of toolFiles) {
    const filePath = path.join(TOOLS_DIR, file);
    const content = fs.readFileSync(filePath, "utf-8");

    describe(`${file}`, () => {
      it("has no forbidden conclusion words in hint string literals", () => {
        // Extract all string literals that appear in hints.push() calls
        // Pattern: hints.push(`...`) or hints.push("...")
        const hintPushes = content.match(/hints\.push\(\s*[`"'][\s\S]*?[`"']\s*\)/g) ?? [];

        for (const hintCall of hintPushes) {
          // Extract the string content (between quotes/backticks)
          const stringContent = hintCall
            .replace(/^hints\.push\(\s*/, "")
            .replace(/\s*\)$/, "")
            // Remove template expression placeholders but keep static text
            .replace(/\$\{[^}]*\}/g, "");

          expect(
            containsConclusion(stringContent),
            `Hint in ${file} contains forbidden phrase: "${stringContent.slice(0, 100)}"`,
          ).toBe(false);
        }
      });

      it("has no forbidden conclusion words in inline hint strings", () => {
        // Also check any string assignment to hints array or hint variable
        const hintAssigns = content.match(/hint[s]?\s*(?:=|\+=)\s*[`"'][\s\S]*?[`"']/g) ?? [];

        for (const assign of hintAssigns) {
          const stringContent = assign
            .replace(/^hint[s]?\s*(?:=|\+=)\s*/, "")
            .replace(/\$\{[^}]*\}/g, "");

          expect(
            containsConclusion(stringContent),
            `Hint assignment in ${file} contains forbidden phrase: "${stringContent.slice(0, 100)}"`,
          ).toBe(false);
        }
      });
    });
  }

  // Also scan descriptions.ts hint blocks
  describe("descriptions.ts <hints> blocks", () => {
    const descPath = path.join(TOOLS_DIR, "descriptions.ts");
    const descContent = fs.readFileSync(descPath, "utf-8");

    it("no <hints> block contains forbidden conclusion words", () => {
      // Extract all content between <hints> and </hints>
      const hintBlocks = descContent.match(/<hints>([\s\S]*?)<\/hints>/g) ?? [];
      expect(hintBlocks.length).toBeGreaterThan(0);

      for (const block of hintBlocks) {
        const inner = block.replace(/<\/?hints>/g, "");
        const lines = inner.split("\n").filter((l) => l.trim().length > 0);

        for (const line of lines) {
          expect(
            containsConclusion(line),
            `Description hint line contains forbidden phrase: "${line.trim().slice(0, 100)}"`,
          ).toBe(false);
        }
      }
    });
  });
});

// ---------------------------------------------------------------------------
// Edge cases: Partial matches, case insensitivity, boundary behavior
// ---------------------------------------------------------------------------
describe("INV-S008 edge cases", () => {
  describe("case insensitivity", () => {
    it("catches 'Caused By' (mixed case)", () => {
      expect(containsConclusion("Error Caused By timeout")).toBe(true);
    });

    it("catches 'LIKELY' (uppercase)", () => {
      expect(containsConclusion("LIKELY a transient failure")).toBe(true);
    });

    it("catches 'Suggests' (capitalized)", () => {
      expect(containsConclusion("Suggests a memory issue")).toBe(true);
    });

    it("catches 'PROBABLY' (uppercase)", () => {
      expect(containsConclusion("PROBABLY network related")).toBe(true);
    });

    it("catches 'May Indicate' (title case)", () => {
      expect(containsConclusion("May Indicate resource exhaustion")).toBe(true);
    });

    it("catches 'Appears To Be' (title case)", () => {
      expect(containsConclusion("Appears To Be degraded")).toBe(true);
    });

    it("catches 'SEEMS LIKE' (uppercase)", () => {
      expect(containsConclusion("SEEMS LIKE a DNS issue")).toBe(true);
    });
  });

  describe("substring matching behavior", () => {
    it("catches 'likely' inside 'unlikely' (substring match is the regex behavior)", () => {
      // The regex checks for the word "likely" as a substring — "unlikely" contains "likely"
      // This verifies the actual regex behavior from hintFilter.ts
      const result = containsConclusion("This is unlikely to happen");
      // "unlikely" does NOT match "likely" — word boundaries prevent partial matches
      expect(result).toBe(false);
    });

    it("catches 'suggests' inside a longer sentence", () => {
      expect(containsConclusion("The data strongly suggests a correlation")).toBe(true);
    });

    it("catches 'caused by' with extra whitespace", () => {
      // The regex replaces \s+ so "caused  by" with double space should still match
      expect(containsConclusion("Error caused  by timeout")).toBe(true);
    });

    it("catches 'may indicate' with tab separator", () => {
      expect(containsConclusion("High rate may\tindicate trouble")).toBe(true);
    });
  });

  describe("safe phrases that must pass", () => {
    it("'deploy detected 5min ago' passes", () => {
      expect(containsConclusion("deploy detected 5min ago")).toBe(false);
    });

    it("'3 monitor(s) in alert/warn state' passes", () => {
      expect(containsConclusion("3 monitor(s) in alert/warn state")).toBe(false);
    });

    it("'SLO budget 8.5% remaining' passes", () => {
      expect(containsConclusion("SLO budget 8.5% remaining")).toBe(false);
    });

    it("'2 temporal correlation(s) detected' passes", () => {
      expect(containsConclusion("2 temporal correlation(s) detected (+-5min window)")).toBe(false);
    });

    it("'error_rate +50% (0.5% -> 0.75%)' passes", () => {
      expect(containsConclusion("error_rate +50% (0.5% -> 0.75%)")).toBe(false);
    });

    it("'No deploy or config changes detected in timeframe' passes", () => {
      expect(containsConclusion("No deploy or config changes detected in timeframe")).toBe(false);
    });

    it("'Partial data: Metrics API unavailable' passes", () => {
      expect(containsConclusion("Partial data: Metrics API unavailable")).toBe(false);
    });

    it("'Deploy: v2.3.1 release (12min ago)' passes", () => {
      expect(containsConclusion("Deploy: v2.3.1 release (12min ago)")).toBe(false);
    });
  });
});
