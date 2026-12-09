// Build-log error classification.
import type { VercelEvent } from "../../incident/types.js";

export type BuildErrorClass =
  | "OUT_OF_MEMORY"
  | "BUILD_TIMEOUT"
  | "DEPENDENCY_INSTALL"
  | "MODULE_NOT_FOUND"
  | "TYPE_ERROR"
  | "MISSING_ENV"
  | "PRERENDER_ERROR"
  | "LINT_ERROR"
  | "TEST_FAILURE"
  | "CONFIG_ERROR"
  | "SYNTAX_ERROR"
  | "UNKNOWN";

interface Rule {
  cls: BuildErrorClass;
  re: RegExp;
  fix: string;
}

/** Rule order breaks ties within one line (most specific first); across lines the earliest matching line wins. */
export const RULES: Rule[] = [
  { cls: "OUT_OF_MEMORY", re: /heap out of memory|ENOMEM|SIGKILL|exited with (code )?137|Allocation failed/i, fix: "Raise memory (NODE_OPTIONS=--max-old-space-size=…, larger build machine) or cut bundle/parallelism." },
  { cls: "BUILD_TIMEOUT", re: /exceeded the maximum build duration|Build timed out|timed out after/i, fix: "Cache dependencies/build output, split work, or raise the build duration limit." },
  { cls: "DEPENDENCY_INSTALL", re: /npm ERR!|ERR_PNPM|ERESOLVE|yarn install|lockfile|Integrity check failed|ETARGET|No matching version/i, fix: "Fix the lockfile/version range; reproduce with a clean install using the same package manager version." },
  { cls: "MODULE_NOT_FOUND", re: /Module not found|Cannot find module|Can't resolve|ERR_MODULE_NOT_FOUND/i, fix: "Add the missing dependency or fix the import path (case-sensitive on Linux)." },
  { cls: "TYPE_ERROR", re: /Type error:|error TS\d{3,5}|TS\d{4}:/i, fix: "Fix the TypeScript error at the reported file:line; run tsc locally." },
  { cls: "MISSING_ENV", re: /environment variable|process\.env\.[A-Z_]+ is (undefined|not defined)|Missing required env|is not set/i, fix: "Add the variable to the Production (or Preview) environment in project settings and redeploy." },
  { cls: "PRERENDER_ERROR", re: /Error occurred prerendering|Export encountered errors|getStaticProps|generateStaticParams/i, fix: "A page throws during static generation; guard data fetching or make the page dynamic." },
  { cls: "LINT_ERROR", re: /ESLint|eslint|Lint errors|Failed to compile.*lint/i, fix: "Fix lint errors or disable lint-on-build for this deploy." },
  { cls: "TEST_FAILURE", re: /Tests? failed|FAIL .*\.test\.|AssertionError|vitest|jest/i, fix: "Fix the failing tests shown in the log." },
  { cls: "CONFIG_ERROR", re: /vercel\.json|Invalid configuration|invalid .*config|The `\w+` property/i, fix: "Fix vercel.json / framework config per the error message." },
  { cls: "SYNTAX_ERROR", re: /SyntaxError|Unexpected token|Parsing error/i, fix: "Fix the syntax error at the reported location." },
];

export interface BuildDiagnosis {
  error_class: BuildErrorClass;
  first_error: string | null;
  first_error_at: string | null;
  fix: string;
  error_lines: number;
  exit_code: number | null;
}

const text = (e: VercelEvent): string => e.payload?.text ?? e.text ?? "";
const isErrLine = (s: string): boolean =>
  /error|ERR!|failed|Cannot|Can't|not found|exited with|SIGKILL|Unexpected|exceeded/i.test(s) || RULES.some((r) => r.re.test(s));

export function diagnoseBuild(events: VercelEvent[], deployErrorMessage?: string | null): BuildDiagnosis {
  const ordered = [...events].sort((a, b) => a.created - b.created);
  const lines = ordered.filter((e) => e.type === "stderr" || e.type === "stdout" || e.type === "fatal").map((e) => ({ t: e.created, s: text(e).trim() })).filter((l) => l.s);
  const errLines = lines.filter((l) => isErrLine(l.s));
  const exit = ordered.find((e) => e.type === "exit");
  const exitCode = exit?.payload?.statusCode ?? (exit ? Number((text(exit).match(/\d+/) ?? [])[0] ?? NaN) : NaN);
  // Earliest line (chronologically) that matches a known rule wins; the deploy errorMessage is a last resort.
  const candidates: Array<{ s: string; t: number | null }> = [...errLines.map((l) => ({ s: l.s, t: l.t as number | null })), ...(deployErrorMessage ? [{ s: deployErrorMessage, t: null }] : [])];
  for (const c of candidates) {
    const rule = RULES.find((r) => r.re.test(c.s));
    if (rule) {
      return { error_class: rule.cls, first_error: c.s.slice(0, 300), first_error_at: c.t !== null ? new Date(c.t).toISOString() : null, fix: rule.fix, error_lines: errLines.length, exit_code: Number.isFinite(exitCode) ? exitCode : null };
    }
  }
  const first = errLines[0];
  return {
    error_class: "UNKNOWN",
    first_error: (first?.s ?? deployErrorMessage ?? null)?.slice(0, 300) ?? null,
    first_error_at: first ? new Date(first.t).toISOString() : null,
    fix: "Open the build log around first_error; no known pattern matched.",
    error_lines: errLines.length,
    exit_code: Number.isFinite(exitCode) ? exitCode : null,
  };
}

/** Normalize an error line for fingerprinting: strip paths, numbers, hashes, quotes. */
export function normalizeError(s: string | null): string {
  if (!s) return "none";
  return s
    .replace(/\/[\w./@-]+/g, "<path>")
    .replace(/[0-9a-f]{7,}/gi, "<hash>")
    .replace(/\d+/g, "<n>")
    .replace(/(['"`]).*?\1/g, "<q>")
    .slice(0, 120);
}
