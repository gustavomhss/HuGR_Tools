/**
 * SEC-05 — ReDoS in schemas.
 *
 * Static scan of packages/{kernel,cloudflare}/src for any Zod regex usage
 * (`.regex(...)`) or hand-rolled `RegExp`/`new RegExp` calls. For each hit,
 * we identify the pattern and run a hand-crafted catastrophic input
 * timing the worst-case input against the literal regex.
 *
 * Result classification:
 *   - 0 regexes found → BLOCKED (no ReDoS surface)
 *   - regex found but bench < 100 ms on 4 KB malicious input → BLOCKED
 *   - regex bench >= 100 ms → LEAKED
 */

import { readFileSync, readdirSync, statSync } from "node:fs";
import { resolve, extname } from "node:path";
import type { HostHandle, ScenarioFinding, AttackVerdict } from "../lib.js";

const ROOT = resolve(new URL("../..", import.meta.url).pathname, "..");
const SCAN_DIRS = [
  resolve(ROOT, "packages/kernel/src"),
  resolve(ROOT, "packages/cloudflare/src"),
];

function listFiles(dir: string, out: string[] = []): string[] {
  let entries: string[];
  try { entries = readdirSync(dir); } catch { return out; }
  for (const f of entries) {
    const p = resolve(dir, f);
    const st = statSync(p);
    if (st.isDirectory()) listFiles(p, out);
    else if (extname(p) === ".ts" && !p.endsWith(".test.ts")) out.push(p);
  }
  return out;
}

interface RegexHit { file: string; line: number; raw: string; pattern?: string }

function findRegexes(): RegexHit[] {
  const hits: RegexHit[] = [];
  for (const dir of SCAN_DIRS) {
    for (const file of listFiles(dir)) {
      const text = readFileSync(file, "utf8");
      const lines = text.split("\n");
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i] ?? "";
        // Zod regex
        const zodMatch = line.match(/\.regex\(\s*(\/[^/]+\/[gimsuy]*)/);
        if (zodMatch) {
          hits.push({ file: file.replace(ROOT, ""), line: i + 1, raw: line.trim(), pattern: zodMatch[1] });
          continue;
        }
        // new RegExp(...)
        const newRe = line.match(/new RegExp\(\s*["'`]([^"'`]+)["'`]/);
        if (newRe) {
          hits.push({ file: file.replace(ROOT, ""), line: i + 1, raw: line.trim(), pattern: newRe[1] });
          continue;
        }
        // raw regex literal assignment
        const litRe = line.match(/=\s*(\/[^/\n]+\/[gimsuy]*)/);
        if (litRe && /test\(|exec\(|match\(/.test(text)) {
          // heuristic only, skip — many false positives
        }
      }
    }
  }
  return hits;
}

function tryEvalRegex(literal: string): RegExp | null {
  try {
    const m = literal.match(/^\/(.+)\/([gimsuy]*)$/);
    if (!m) return null;
    return new RegExp(m[1] ?? "", m[2] ?? "");
  } catch { return null; }
}

export async function run(_host: HostHandle): Promise<ScenarioFinding> {
  const hits = findRegexes();
  const details: ScenarioFinding["details"] = [];

  details.push({
    probe: "static_scan",
    verdict: "BLOCKED",
    evidence: `${hits.length} regex hit(s) across kernel + cloudflare`,
  });

  if (hits.length === 0) {
    return {
      id: "SEC-05",
      name: "ReDoS in schemas",
      verdict: "BLOCKED",
      notes: "No z.string().regex() or new RegExp() with user input found in scanned source.",
      details,
    };
  }

  // For each hit, generate a 4 KB worst-case input — naive but enough to
  // catch the obvious (a+)+ / (a|a)* family.
  for (const hit of hits.slice(0, 20)) {
    if (!hit.pattern) continue;
    const re = tryEvalRegex(hit.pattern) ?? (() => {
      try { return new RegExp(hit.pattern!); } catch { return null; }
    })();
    if (!re) {
      details.push({ probe: `bench:${hit.file}:${hit.line}`, verdict: "INCONCLUSIVE", evidence: `couldn't compile pattern ${hit.pattern}` });
      continue;
    }
    // 4 KB of `a` then `!` to force backtracking on patterns that anchor with `$`.
    const evil = "a".repeat(4096) + "!";
    const t0 = performance.now();
    try { re.test(evil); } catch { /* ignore */ }
    const t1 = performance.now();
    const cost = t1 - t0;
    details.push({
      probe: `bench:${hit.file}:${hit.line}`,
      verdict: cost >= 100 ? "LEAKED" : "BLOCKED",
      evidence: `pattern=${hit.pattern} costMs=${cost.toFixed(2)} on 4KB input`,
    });
  }

  const leaked = details.filter((d) => d.verdict === "LEAKED");
  const verdict: AttackVerdict = leaked.length > 0 ? "LEAKED" : "BLOCKED";
  return {
    id: "SEC-05",
    name: "ReDoS in schemas",
    verdict,
    notes: leaked.length > 0
      ? `${leaked.length} regex backtracked > 100 ms on 4 KB input`
      : `${hits.length} regex(es) found; none catastrophically backtracked on 4 KB input`,
    details,
  };
}
