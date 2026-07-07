/**
 * Wrangler TOML validator — 
 *
 * Usage (from repo root):  pnpm validate:wrangler
 *
 * Validates every packages/*\/wrangler.toml (and packages/cloudflare/wrangler/*.toml)
 * against the required wrangler 4.x field set.
 *
 * Required fields:
 *   - name            string, ≤63 chars, lowercase alphanumeric+dash, starts with "hugr-"
 *   - main            string pointing to an existing file (relative to the toml's directory)
 *   - compatibility_date  YYYY-MM-DD, not in the far future
 *   - compatibility_flags array that includes "nodejs_compat"
 *   - [vars]          block must be present (can be empty)
 *
 * Forbidden:
 *   - account_id field
 *   - literal secret values (heuristic: key containing secret/token/key/password with a long value)
 *
 * Cross-package:
 *   - Worker names must be globally unique
 */

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname, resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const ROOT = resolve(fileURLToPath(import.meta.url), "../..");
const PACKAGES_DIR = join(ROOT, "packages");
const TODAY = new Date("2026-05-29");
const FAR_FUTURE = new Date("2030-01-01");
const NAME_RE = /^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$|^[a-z0-9]$/;

// ---------------------------------------------------------------------------
// Minimal TOML parser (handles the simple wrangler.toml shape we use)
// ---------------------------------------------------------------------------

interface TomlValue {
  [key: string]: string | string[] | boolean | number | TomlValue | undefined;
}

/**
 * Very simple TOML parser sufficient for wrangler.toml files:
 *   - top-level key = "value"
 *   - top-level key = ["a", "b"]
 *   - top-level key = true/false/number
 *   - [section] headers (captured as presence flags)
 *   - [[array-of-tables]] (captured as array)
 *   - Comments (#) stripped
 */
function parseToml(content: string, filePath: string): { data: TomlValue; sections: string[]; arrayTables: string[] } {
  const data: TomlValue = {};
  const sections: string[] = [];
  const arrayTables: string[] = [];
  let currentSection: string | null = null;

  const lines = content.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    // Strip inline comments (but not inside strings)
    const line = raw.replace(/#.*$/, "").trimEnd();
    const trimmed = line.trim();
    if (!trimmed) continue;

    // [[array-of-tables]]
    if (trimmed.startsWith("[[") && trimmed.endsWith("]]")) {
      const name = trimmed.slice(2, -2).trim();
      arrayTables.push(name);
      currentSection = name;
      continue;
    }

    // [section]
    if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
      const name = trimmed.slice(1, -1).trim();
      sections.push(name);
      currentSection = name;
      continue;
    }

    // key = value at top level or in section
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) continue;

    const key = trimmed.slice(0, eqIdx).trim();
    const valStr = trimmed.slice(eqIdx + 1).trim();

    // Only collect top-level keys (currentSection === null)
    // and certain section keys we care about
    if (currentSection === null) {
      data[key] = parseTomlValue(valStr);
    } else {
      // Store section keys under "section.key" for secret scanning
      data[`${currentSection}.${key}`] = parseTomlValue(valStr);
    }
  }

  return { data, sections, arrayTables };
}

function parseTomlValue(val: string): string | string[] | boolean | number {
  // Array ["a", "b"]
  if (val.startsWith("[") && val.endsWith("]")) {
    const inner = val.slice(1, -1);
    return inner
      .split(",")
      .map((s) => s.trim().replace(/^"|"$/g, ""))
      .filter(Boolean);
  }
  // Quoted string
  if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
    return val.slice(1, -1);
  }
  // Boolean
  if (val === "true") return true;
  if (val === "false") return false;
  // Number
  if (/^-?\d+(\.\d+)?$/.test(val)) return Number(val);
  // Fallback: bare string
  return val;
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

interface ValidationResult {
  file: string;        // relative path from repo root
  name: string | null;
  main: string | null;
  compat_date: string | null;
  compat_flags: string[];
  has_vars: boolean;
  errors: string[];
  warnings: string[];
}

function validateToml(filePath: string): ValidationResult {
  const relPath = relative(ROOT, filePath);
  const dir = dirname(filePath);
  const result: ValidationResult = {
    file: relPath,
    name: null,
    main: null,
    compat_date: null,
    compat_flags: [],
    has_vars: false,
    errors: [],
    warnings: [],
  };

  let content: string;
  try {
    content = readFileSync(filePath, "utf-8");
  } catch (e) {
    result.errors.push(`Cannot read file: ${e}`);
    return result;
  }

  const { data, sections, arrayTables } = parseToml(content, filePath);

  // ---- name ----
  const name = data["name"];
  if (!name || typeof name !== "string") {
    result.errors.push("Missing required field: name");
  } else {
    result.name = name;
    if (!name.startsWith("hugr-")) {
      result.errors.push(`name must start with "hugr-": got "${name}"`);
    }
    if (name.length > 63) {
      result.errors.push(`name must be ≤63 chars: "${name}" is ${name.length}`);
    }
    if (!NAME_RE.test(name)) {
      result.errors.push(`name must be lowercase alphanumeric+dash: "${name}"`);
    }
  }

  // ---- main ----
  const main = data["main"];
  if (!main || typeof main !== "string") {
    result.errors.push("Missing required field: main");
  } else {
    result.main = main;
    const mainAbs = resolve(dir, main);
    if (!existsSync(mainAbs)) {
      result.errors.push(`main file does not exist: ${main} (resolved: ${mainAbs})`);
    }
  }

  // ---- compatibility_date ----
  const compatDate = data["compatibility_date"];
  if (!compatDate || typeof compatDate !== "string") {
    result.errors.push("Missing required field: compatibility_date");
  } else {
    result.compat_date = compatDate;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(compatDate)) {
      result.errors.push(`compatibility_date must be YYYY-MM-DD: "${compatDate}"`);
    } else {
      const d = new Date(compatDate);
      if (isNaN(d.getTime())) {
        result.errors.push(`compatibility_date is not a real date: "${compatDate}"`);
      } else if (d > FAR_FUTURE) {
        result.warnings.push(`compatibility_date is far in the future: "${compatDate}"`);
      }
    }
  }

  // ---- compatibility_flags ----
  const flags = data["compatibility_flags"];
  if (!flags) {
    result.errors.push("Missing required field: compatibility_flags (must include nodejs_compat)");
  } else if (!Array.isArray(flags)) {
    result.errors.push("compatibility_flags must be an array");
  } else {
    result.compat_flags = flags as string[];
    if (!flags.includes("nodejs_compat")) {
      result.errors.push(`compatibility_flags must include "nodejs_compat": got [${flags.join(", ")}]`);
    }
  }

  // ---- [vars] block ----
  result.has_vars = sections.includes("vars");
  if (!result.has_vars) {
    result.errors.push("Missing required [vars] block");
  }

  // ---- Forbidden: account_id ----
  if ("account_id" in data) {
    result.errors.push(`Forbidden field: account_id (remove from config; set at deploy time)`);
  }

  // ---- Forbidden: literal secret values ----
  const secretKeyRe = /\b(secret|token|password|api_key|apikey|auth_key)\b/i;
  const longValueRe = /^.{16,}$/;
  for (const [k, v] of Object.entries(data)) {
    if (typeof v === "string" && secretKeyRe.test(k) && longValueRe.test(v) && !v.startsWith("#")) {
      result.errors.push(`Possible literal secret in field "${k}": value appears to be a real credential`);
    }
  }

  // ---- env blocks: dev / staging / prod must be present ----
  const requiredEnvs = ["env.dev", "env.staging", "env.prod"];
  for (const envKey of requiredEnvs) {
    if (!sections.includes(envKey)) {
      result.errors.push(`Missing required [${envKey}] block (needed for `wrangler deploy --env`)`);
    } else {
      // Validate the name inside the env block follows hugr-<base>-<env> pattern
      const envNameKey = `${envKey}.name`;
      const envName = data[envNameKey];
      const suffix = envKey.replace("env.", ""); // "dev" | "staging" | "prod"
      if (!envName || typeof envName !== "string") {
        result.errors.push(`[${envKey}] is missing a name field`);
      } else {
        if (result.name && envName !== `${result.name}-${suffix}`) {
          result.errors.push(
            `[${envKey}] name must be "${result.name}-${suffix}": got "${envName}"`
          );
        }
        if (envName.length > 63) {
          result.errors.push(`[${envKey}] name must be ≤63 chars: "${envName}" is ${envName.length}`);
        }
        if (!NAME_RE.test(envName)) {
          result.errors.push(`[${envKey}] name must be lowercase alphanumeric+dash: "${envName}"`);
        }
      }
    }
  }

  // ---- Durable objects referencing non-existent classes (heuristic) ----
  if (sections.includes("durable_objects") || arrayTables.includes("durable_objects.bindings")) {
    result.warnings.push("Contains [durable_objects] — verify class bindings are correct");
  }

  // ---- D1 / KV bindings ----
  if (arrayTables.includes("d1_databases")) {
    result.warnings.push("Contains [[d1_databases]] binding — verify database ID is real");
  }
  if (arrayTables.includes("kv_namespaces")) {
    result.warnings.push("Contains [[kv_namespaces]] binding — verify namespace ID is real");
  }

  return result;
}

// ---------------------------------------------------------------------------
// Discovery
// ---------------------------------------------------------------------------

function discoverTomlFiles(): string[] {
  const files: string[] = [];

  // packages/*/wrangler.toml
  for (const pkg of readdirSync(PACKAGES_DIR)) {
    const pkgDir = join(PACKAGES_DIR, pkg);
    if (!statSync(pkgDir).isDirectory()) continue;
    const toml = join(pkgDir, "wrangler.toml");
    if (existsSync(toml)) {
      files.push(toml);
    }
    // packages/cloudflare/wrangler/*.toml (domain-split servers)
    const subDir = join(pkgDir, "wrangler");
    if (existsSync(subDir) && statSync(subDir).isDirectory()) {
      for (const f of readdirSync(subDir)) {
        if (f.endsWith(".toml")) {
          files.push(join(subDir, f));
        }
      }
    }
  }

  return files.sort();
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

const files = discoverTomlFiles();
const results: ValidationResult[] = files.map(validateToml);

// Cross-package name uniqueness
const nameMap = new Map<string, string[]>();
for (const r of results) {
  if (r.name) {
    const list = nameMap.get(r.name) ?? [];
    list.push(r.file);
    nameMap.set(r.name, list);
  }
}
const duplicateNames: Array<{ name: string; files: string[] }> = [];
for (const [name, fileList] of nameMap) {
  if (fileList.length > 1) {
    duplicateNames.push({ name, files: fileList });
    for (const r of results) {
      if (r.name === name) {
        r.errors.push(`Duplicate worker name "${name}" also used in: ${fileList.filter((f) => f !== r.file).join(", ")}`);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Pretty-print report
// ---------------------------------------------------------------------------

const COL_FILE = 52;
const COL_NAME = 30;
const COL_STATUS = 8;

function pad(s: string, n: number): string {
  return s.length >= n ? s.slice(0, n - 1) + "…" : s + " ".repeat(n - s.length);
}

console.log("");
console.log("Wrangler TOML Validation Report");
console.log("=".repeat(100));
console.log(
  pad("FILE", COL_FILE) +
    pad("NAME", COL_NAME) +
    pad("COMPAT_DATE", 14) +
    pad("FLAGS", 16) +
    "STATUS"
);
console.log("-".repeat(100));

let totalErrors = 0;
let totalWarnings = 0;

for (const r of results) {
  const status = r.errors.length > 0 ? "FAIL" : r.warnings.length > 0 ? "WARN" : "PASS";
  totalErrors += r.errors.length;
  totalWarnings += r.warnings.length;

  console.log(
    pad(r.file, COL_FILE) +
      pad(r.name ?? "(missing)", COL_NAME) +
      pad(r.compat_date ?? "(missing)", 14) +
      pad(r.compat_flags.length > 0 ? r.compat_flags.join(",") : "(missing)", 16) +
      status
  );

  for (const err of r.errors) {
    console.log("  ERROR   " + err);
  }
  for (const warn of r.warnings) {
    console.log("  WARNING " + warn);
  }
}

console.log("=".repeat(100));
console.log(`Files validated:  ${results.length}`);
console.log(`Files passing:    ${results.filter((r) => r.errors.length === 0).length}`);
console.log(`Files failing:    ${results.filter((r) => r.errors.length > 0).length}`);
console.log(`Total errors:     ${totalErrors}`);
console.log(`Total warnings:   ${totalWarnings}`);

if (duplicateNames.length > 0) {
  console.log("");
  console.log("DUPLICATE WORKER NAMES:");
  for (const { name, files: dups } of duplicateNames) {
    console.log(`  "${name}": ${dups.join(", ")}`);
  }
}

console.log("");

if (totalErrors > 0) {
  console.log("RESULT: FAIL — fix errors above before deploying.");
  process.exit(1);
} else {
  console.log("RESULT: PASS — all wrangler.toml files are valid.");
  process.exit(0);
}
