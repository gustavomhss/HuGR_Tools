#!/usr/bin/env node
/**
 * W13-SCHEMA-CAPS — Layer 2 schema codemod.
 *
 * Adds `.max(N)` caps to every bare `z.string()` and `z.array(...)` in tool
 * schema files, based on a field-name heuristic.  Existing `.max()` calls are
 * left untouched.  Behavior-preserving: caps are above typical valid inputs.
 *
 * Run:
 *   npx tsx scripts/quality-bench/codemod-schema-caps.ts [--dry-run]
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const DRY_RUN = process.argv.includes("--dry-run");
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WORKTREE = path.resolve(__dirname, "../../");

// ── Field-name heuristic ─────────────────────────────────────────────────────

/**
 * Returns the `.max(N)` cap to inject for a z.string() based on the field name.
 * Returns null if the field already has a max (caller's responsibility to check).
 */
function stringMaxForField(fieldName: string): string {
  const n = fieldName.toLowerCase().replace(/[_-]/g, "");

  // Email fields
  if (/email|mail/.test(n)) return ".max(320)";

  // URL/URI fields
  if (/^(url|uri|href|link|endpoint|source|target|redirect|callback|webhook|origin|referer|base_?url|icon|image|avatar|logo|thumbnail|photo|picture)$/.test(n) ||
      /url$|uri$|href$|link$|endpoint$/.test(n)) {
    return ".max(2048)";
  }

  // Long text fields
  if (/description|notes?|comment|body|message|reason|summary|detail|content|text|bio|about|overview|explanation|rationale|context/.test(n)) {
    return ".max(10000)";
  }

  // Query/search/filter fields
  if (/^(query|filter|search|q|pattern|keyword|term|expression|condition|selector|criteria)$/.test(n) ||
      /query$|filter$|search$|pattern$/.test(n)) {
    return ".max(4096)";
  }

  // ID/reference fields
  if (/^(id|uuid|ref|key|slug|token|handle|alias|code|type|kind|status|state|stage|phase|tier|plan|role|scope|mode|format|version|tag|label|category|namespace|prefix|suffix|locale|lang|currency|country|region|zone|env|environment)$/.test(n) ||
      /_id$|_uuid$|_ref$|_key$|_slug$|_token$|_code$|_type$|_kind$|_status$|_state$|_name$/.test(n) ||
      /^(id|uuid|ref|key|slug)_/.test(n)) {
    return ".max(256)";
  }

  // Name/title/label
  if (/^(name|title|label|heading|subject|topic|display_?name|first_?name|last_?name|full_?name|username|handle|alias)$/.test(n) ||
      /name$|title$|label$/.test(n)) {
    return ".max(256)";
  }

  // Path/file fields
  if (/path$|file$|filename$|directory$|folder$/.test(n) || /^(path|file|filename|directory|folder)$/.test(n)) {
    return ".max(1024)";
  }

  // Default
  return ".max(1024)";
}

/**
 * Returns the `.max(N)` cap to inject for a z.array() based on the field name.
 */
function arrayMaxForField(fieldName: string): string {
  const n = fieldName.toLowerCase().replace(/[_-]/g, "");
  // All arrays default to 100 — same cap for ids/items/values per spec.
  return ".max(100)";
}

// ── Regex helpers ─────────────────────────────────────────────────────────────

/**
 * Matches `z.string()` not followed by `.max(` within the same token.
 *
 * We need to:
 *   1) Find `z.string()` tokens
 *   2) Check the FULL chain after them to see if `.max(` appears before
 *      the next significant token (next field, closing paren, etc.)
 *
 * Strategy: process the file content as a whole string, find field-context,
 * then do targeted replacements.
 */

// Matches field assignment in z.object — captures the field name and the value start.
// Handles:  fieldName: z.string()  OR  fieldName:\n    z.string()
const FIELD_ASSIGN_RE = /(\b[\w]+)\s*:\s*((?:z\.[a-zA-Z]+\([^)]*\)\.)*z\.[a-zA-Z]+\([^)]*\))/g;

// ── Core codemod ─────────────────────────────────────────────────────────────

interface Result {
  file: string;
  stringsPatched: number;
  arraysPatched: number;
}

/**
 * Process a single schema.ts file.
 * Returns counts of patches applied.
 */
function processFile(filePath: string): Result {
  const original = fs.readFileSync(filePath, "utf8");
  let content = original;

  let stringsPatched = 0;
  let arraysPatched = 0;

  // We use a line-by-line approach combined with lookahead to handle both
  // single-line and multiline field definitions.
  //
  // The schema files are very regular:
  //   field_name: z.string().optional().describe(...)
  //   field_name:\n    z.string()\n    .optional()...
  //
  // We process by scanning for field name + z.string()/z.array() pairs.

  // Split into lines for processing; we'll rejoin at the end.
  const lines = content.split("\n");
  const result: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;

    // ── Single-line: `field_name: z.string()` or `field_name: z.string().optional()...`
    // Match: word chars, colon, optional spaces, then z.string()
    const inlineStringMatch = line.match(/^(\s*)([\w]+)\s*:\s*(z\.string\(\)(?!\s*\n))(.*)/);
    if (inlineStringMatch) {
      const [, indent, fieldName, , rest] = inlineStringMatch as [string, string, string, string, string];
      // Check if .max( is already present in the rest of this line or the next few lines
      // (for multiline chain). We need to look ahead for continuation.
      const chain = gatherChain(lines, i);
      if (!chain.includes(".max(")) {
        const cap = stringMaxForField(fieldName);
        // Insert .max(N) right after z.string()
        const newLine = line.replace(/z\.string\(\)/, `z.string()${cap}`);
        result.push(newLine);
        stringsPatched++;
        i++;
        continue;
      }
    }

    // ── Single-line: `field_name: z.array(...)`
    const inlineArrayMatch = line.match(/^(\s*)([\w]+)\s*:\s*(z\.array\([^)]*\))(.*)/);
    if (inlineArrayMatch) {
      const [, , fieldName, , rest] = inlineArrayMatch as [string, string, string, string, string];
      const chain = gatherChain(lines, i);
      if (!chain.includes(".max(")) {
        const cap = arrayMaxForField(fieldName);
        // Insert .max(N) right after z.array(...)
        const newLine = line.replace(/(z\.array\([^)]*\))/, `$1${cap}`);
        result.push(newLine);
        arraysPatched++;
        i++;
        continue;
      }
    }

    // ── Multiline form A: `  fieldName:` (nothing after colon)
    // Pattern: `  fieldName:\n    z.string()\n    .optional()...`
    const fieldNameOnlyMatch = line.match(/^(\s*)([\w]+)\s*:\s*$/);
    if (fieldNameOnlyMatch) {
      const [, indent, fieldName] = fieldNameOnlyMatch as [string, string, string];
      // Look ahead for z.string() or z.array() on subsequent lines
      let j = i + 1;
      // Skip blank lines
      while (j < lines.length && lines[j]!.trim() === "") j++;
      if (j < lines.length) {
        const nextLine = lines[j]!;
        if (/z\.string\(\)/.test(nextLine)) {
          // Gather full chain from j
          const chain = gatherChain(lines, j);
          if (!chain.includes(".max(")) {
            const cap = stringMaxForField(fieldName);
            result.push(line);
            const newNextLine = nextLine.replace(/z\.string\(\)/, `z.string()${cap}`);
            result.push(newNextLine);
            stringsPatched++;
            i = j + 1;
            continue;
          }
        } else if (/z\.array\(/.test(nextLine) && /z\.array\([^)]*\)/.test(nextLine)) {
          const chain = gatherChain(lines, j);
          if (!chain.includes(".max(")) {
            const cap = arrayMaxForField(fieldName);
            result.push(line);
            const newNextLine = nextLine.replace(/(z\.array\([^)]*\))/, `$1${cap}`);
            result.push(newNextLine);
            arraysPatched++;
            i = j + 1;
            continue;
          }
        }
      }
    }

    // ── Multiline form B: `  fieldName: z` (just `z` on the field line, type method on next)
    // Pattern: `  fieldName: z\n    .string()\n    .optional()...`
    const fieldWithZMatch = line.match(/^(\s*)([\w]+)\s*:\s*z\s*$/);
    if (fieldWithZMatch) {
      const [, indent, fieldName] = fieldWithZMatch as [string, string, string];
      let j = i + 1;
      while (j < lines.length && lines[j]!.trim() === "") j++;
      if (j < lines.length) {
        const nextLine = lines[j]!;
        // Next line should be `.string()` or `.array(...)`
        if (/^\s*\.string\(\)/.test(nextLine)) {
          // Gather chain from j (the .string() line)
          const chain = gatherChain(lines, j);
          if (!chain.includes(".max(")) {
            const cap = stringMaxForField(fieldName);
            result.push(line);
            const newNextLine = nextLine.replace(/\.string\(\)/, `.string()${cap}`);
            result.push(newNextLine);
            stringsPatched++;
            i = j + 1;
            continue;
          }
        } else if (/^\s*\.array\([^)]*\)/.test(nextLine)) {
          const chain = gatherChain(lines, j);
          if (!chain.includes(".max(")) {
            const cap = arrayMaxForField(fieldName);
            result.push(line);
            const newNextLine = nextLine.replace(/(\.array\([^)]*\))/, `$1${cap}`);
            result.push(newNextLine);
            arraysPatched++;
            i = j + 1;
            continue;
          }
        }
      }
    }

    result.push(line);
    i++;
  }

  let patched = result.join("\n");

  // ── Compact fallback pass: handle single-line z.object({ field: z.string()... })
  // These schemas fit entirely on one line and are missed by the line-by-line logic above.
  // Apply a global regex: `(fieldName): z.string()` → `$1: z.string().max(N)`
  // Only fires when z.string() is NOT already followed by .max(
  if (patched.includes("z.string()") && !patched.includes("z.string().max(")) {
    // Find all `fieldName: z.string()` occurrences not already capped
    // We need the field name context to apply the correct cap.
    const compactRe = /\b([\w]+)\s*:\s*z\.string\(\)(?!\.max\()/g;
    let match: RegExpExecArray | null;
    let newContent = patched;
    // Iterate matches to get field names
    const replacements: Array<[string, string]> = [];
    while ((match = compactRe.exec(patched)) !== null) {
      const fieldName = match[1]!;
      const cap = stringMaxForField(fieldName);
      replacements.push([match[0], `${fieldName}: z.string()${cap}`]);
    }
    for (const [from, to] of replacements) {
      // Replace only if not already capped (double-check)
      if (!from.includes(".max(")) {
        newContent = newContent.replace(from, to);
        stringsPatched++;
      }
    }
    patched = newContent;
  }

  // Same for z.array in compact form
  if (/z\.array\([^)]*\)(?!\.max\()/.test(patched)) {
    const compactArrayRe = /\b([\w]+)\s*:\s*(z\.array\([^)]*\))(?!\.max\()/g;
    let match: RegExpExecArray | null;
    const replacements: Array<[string, string]> = [];
    while ((match = compactArrayRe.exec(patched)) !== null) {
      const fieldName = match[1]!;
      const arrayExpr = match[2]!;
      const cap = arrayMaxForField(fieldName);
      replacements.push([match[0], `${fieldName}: ${arrayExpr}${cap}`]);
    }
    for (const [from, to] of replacements) {
      if (!from.includes(".max(")) {
        patched = patched.replace(from, to);
        arraysPatched++;
      }
    }
  }

  if (patched !== original) {
    if (!DRY_RUN) {
      fs.writeFileSync(filePath, patched, "utf8");
    }
  }

  return { file: filePath, stringsPatched, arraysPatched };
}

/**
 * Gather the "chain" starting from line[lineIdx] — the entire continuation
 * of a Zod method chain (lines that start with `.`).
 */
function gatherChain(lines: string[], lineIdx: number): string {
  let chain = lines[lineIdx] ?? "";
  let j = lineIdx + 1;
  while (j < lines.length) {
    const next = lines[j]!.trimStart();
    if (next.startsWith(".")) {
      chain += next;
      j++;
    } else {
      break;
    }
  }
  return chain;
}

// ── Main ──────────────────────────────────────────────────────────────────────

function main() {
  // Find all schema files
  const schemaFiles: string[] = execSync(
    `find ${WORKTREE}/packages -name 'schema.ts' -path '*/src/tools/*' -not -path '*/node_modules/*'`,
    { encoding: "utf8" },
  )
    .trim()
    .split("\n")
    .filter(Boolean);

  console.log(`Found ${schemaFiles.length} schema files.`);
  if (DRY_RUN) console.log("DRY RUN — no files will be written.");

  let totalStrings = 0;
  let totalArrays = 0;
  let filesModified = 0;

  for (const file of schemaFiles) {
    const r = processFile(file);
    if (r.stringsPatched > 0 || r.arraysPatched > 0) {
      filesModified++;
      totalStrings += r.stringsPatched;
      totalArrays += r.arraysPatched;
      if (DRY_RUN) {
        const rel = path.relative(WORKTREE, file);
        console.log(`  ${rel}: +${r.stringsPatched} string caps, +${r.arraysPatched} array caps`);
      }
    }
  }

  console.log(`\nSummary:`);
  console.log(`  Files modified:  ${filesModified}`);
  console.log(`  String caps added: ${totalStrings}`);
  console.log(`  Array caps added:  ${totalArrays}`);
  console.log(`  Total caps added:  ${totalStrings + totalArrays}`);
}

main();
