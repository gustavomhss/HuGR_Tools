/**
 * Build script: emits per-package dist/manifest.json from each packages/<pkg>/src/manifest.ts.
 *
 * Usage (from repo root):  pnpm build:manifests
 *
 * Output: packages/<pkg>/dist/manifest.json for every package that has src/manifest.ts,
 * skipping kernel, forge, ci, and shared.
 *
 * Design:
 * - Uses zod v4's native toJSONSchema (draft 2020-12).
 * - Uses a Node.js ESM loader hook to resolve @hugr/kernel/* subpath exports
 *   via direct source-file paths (works around tsx's CJS-fallback limitation).
 * - Output is deterministic: tools sorted by name; all JSON object keys sorted
 *   alphabetically at every level.
 * - endpoint.url is the production URL when HUGR_PROD_BASE is set, else a
 *   placeholder filled by the deploy script at deploy time.
 * - emits required_scope per tool using deterministic mapping rule (§4).
 * - emits top-level provenance: { repo, commit } populated from git.
 *
 * Prod endpoint URL:
 * - Set HUGR_PROD_BASE to emit a concrete endpoint.url per bundle, parameterized
 *   by the host's production base. Two forms are supported:
 *     1. Template form — base contains the literal "{bundle}" placeholder, which is
 *        replaced with the package name. This covers the subdomain-per-worker shape:
 *          HUGR_PROD_BASE="https://hugr-{bundle}.example.workers.dev/mcp"
 *        → cloudflare: "https://hugr-cloudflare.example.workers.dev/mcp"
 *     2. Path form — base has no placeholder; "/<bundle>" is appended (trailing
 *        slashes on the base are normalized). This covers path-routed bridges:
 *          HUGR_PROD_BASE="https://mcp.example.dev"
 *        → cloudflare: "https://mcp.example.dev/cloudflare"
 * - When HUGR_PROD_BASE is unset, endpoint.url stays "<populated at deploy time>"
 *   so the deploy script (or a later prod-base run) fills it in. This keeps the
 *   default build deterministic and credential-free.
 */

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// ---------------------------------------------------------------------------
// Constants — defined first so the EXTRACT_ENV branch can safely use them.
// ---------------------------------------------------------------------------

const ROOT = resolve(fileURLToPath(import.meta.url), "../..");
const PACKAGES_DIR = join(ROOT, "packages");
const SKIP = new Set(["kernel", "forge", "ci", "shared"]);
const TSX = resolve(ROOT, "node_modules/.bin/tsx");

// commit SHA env — derived once in main, forwarded to all child extractors.
const PROVENANCE_COMMIT_ENV = "BUILD_MANIFESTS_COMMIT";

// prod endpoint base. When set, endpoint.url is emitted per bundle (see
// header docs for the two supported forms). Forwarded as-is to child extractors.
const PROD_BASE_ENV = "HUGR_PROD_BASE";

// Sentinel emitted when HUGR_PROD_BASE is unset; the deploy script fills it in.
const ENDPOINT_URL_PLACEHOLDER = "<populated at deploy time>";

/**
 * derive the production endpoint URL for a bundle from HUGR_PROD_BASE.
 * Returns the deploy-time placeholder when the env is unset/empty so the default
 * build stays deterministic and free of any prod coupling.
 */
function buildEndpointUrl(pkgName: string): string {
  const base = (process.env[PROD_BASE_ENV] ?? "").trim();
  if (!base) return ENDPOINT_URL_PLACEHOLDER;
  // Template form: substitute every "{bundle}" occurrence.
  if (base.includes("{bundle}")) {
    return base.replaceAll("{bundle}", pkgName);
  }
  // Path form: append "/<bundle>", normalizing any trailing slash on the base.
  return `${base.replace(/\/+$/, "")}/${pkgName}`;
}

function deriveGitCommit(): string {
  const r = spawnSync("git", ["rev-parse", "--short", "HEAD"], { cwd: ROOT, encoding: "utf8" });
  if (r.status !== 0 || !r.stdout.trim()) {
    console.warn("[build:manifests] WARNING: could not derive git commit SHA; using 'unknown'.");
    return "unknown";
  }
  const sha = r.stdout.trim();
  try {
    const dirty = spawnSync("git", ["status", "--porcelain"], { cwd: ROOT, encoding: "utf8" });
    if (dirty.status === 0 && dirty.stdout.trim().length > 0) {
      return `${sha}-dirty`;
    }
  } catch {
    // Non-fatal: if we can't determine dirty state, omit the flag.
  }
  return sha;
}

// scope mapping — deterministic rule from the scope-mapping rule §4.
// Applied at manifest-build time only; source tool index.ts files are NOT modified.
const DATADOG_PACKAGES = new Set(["apm", "logs", "monitors", "dashboards", "core"]);

function deriveProviderScope(toolName: string, pkgName: string): string {
  if (toolName.startsWith("cf_"))        return "hugr:toolkits:provider:cloudflare";
  if (toolName.startsWith("stripe_"))    return "hugr:toolkits:provider:stripe";
  if (toolName.startsWith("aws_"))       return "hugr:toolkits:provider:aws";
  if (toolName.startsWith("pd_"))        return "hugr:toolkits:provider:pagerduty";
  if (toolName.startsWith("vercel_"))    return "hugr:toolkits:provider:vercel";
  if (toolName.startsWith("sentry_"))    return "hugr:toolkits:provider:sentry";
  if (toolName.startsWith("supabase_"))  return "hugr:toolkits:provider:supabase";
  if (DATADOG_PACKAGES.has(pkgName))     return "hugr:toolkits:provider:datadog";
  console.warn(`[build:manifests] WARNING: unknown provider for '${toolName}' (pkg=${pkgName}). Emitting hugr:toolkits:provider:unknown.`);
  return "hugr:toolkits:provider:unknown";
}

function buildRequiredScope(toolName: string, pkgName: string, premium: boolean): string[] {
  const scopes = ["hugr:toolkits:read", deriveProviderScope(toolName, pkgName)];
  if (premium) scopes.push("hugr:toolkits:premium");
  return scopes;
}

/** Env variable name that signals we are running as a per-package extractor child. */
const EXTRACT_ENV = "BUILD_MANIFESTS_EXTRACT_PKG";

// ---------------------------------------------------------------------------
// When re-invoked as the inner extractor, handle extraction and exit.
// ---------------------------------------------------------------------------

if (process.env[EXTRACT_ENV]) {
  await runExtractor(process.env[EXTRACT_ENV]!);
  process.exit(0);
}

// ---------------------------------------------------------------------------
// Main: discover packages, write loader hook, orchestrate per-package runs.
// ---------------------------------------------------------------------------

/** Write ESM loader hook that maps @hugr/kernel/* directly to source files. */
function writeLoaderHook(): string {
  const kernelSrc = join(ROOT, "packages/kernel/src").replaceAll("\\", "/");
  const hook =
    `const K = ${JSON.stringify(kernelSrc)};\n` +
    `export async function resolve(spec, ctx, next) {\n` +
    `  if (spec === "@hugr/kernel") return { shortCircuit: true, url: "file://" + K + "/index.ts" };\n` +
    `  if (spec.startsWith("@hugr/kernel/"))\n` +
    `    return { shortCircuit: true, url: "file://" + K + "/" + spec.slice(13) + "/index.ts" };\n` +
    `  return next(spec, ctx);\n` +
    `}\n`;
  const cacheDir = resolve(ROOT, "node_modules/.cache");
  mkdirSync(cacheDir, { recursive: true });
  const hookPath = join(cacheDir, "build-manifests-loader.mjs");
  writeFileSync(hookPath, hook, "utf8");
  return hookPath;
}

const loaderPath = writeLoaderHook();

// Derive commit SHA once so all child processes write the same provenance.
const gitCommit = process.env[PROVENANCE_COMMIT_ENV] ?? deriveGitCommit();

const packageNames = readdirSync(PACKAGES_DIR, { withFileTypes: true })
  .filter(
    (e) =>
      e.isDirectory() &&
      !SKIP.has(e.name) &&
      existsSync(join(PACKAGES_DIR, e.name, "src", "manifest.ts"))
  )
  .map((e) => e.name)
  .sort();

console.log(`[build:manifests] ${packageNames.length} packages to process. commit=${gitCommit}`);

let ok = 0;
const failed: string[] = [];
const scriptPath = fileURLToPath(import.meta.url);

for (const pkgName of packageNames) {
  try {
    execFileSync(TSX, ["--loader", loaderPath, scriptPath], {
      cwd: ROOT,
      // ...process.env forwards HUGR_PROD_BASE so children emit matching URLs.
      env: { ...process.env, [EXTRACT_ENV]: pkgName, [PROVENANCE_COMMIT_ENV]: gitCommit },
      stdio: ["ignore", "pipe", "pipe"],
      encoding: "utf8",
    });
    console.log(`  [ok] ${pkgName}`);
    ok++;
  } catch (err: unknown) {
    const e = err as { stderr?: string; stdout?: string };
    const msg = (e.stderr ?? e.stdout ?? String(err))
      .split("\n")
      .filter((l) => !l.includes("ExperimentalWarning") && !l.includes("--import"))
      .join("\n")
      .slice(0, 300);
    console.error(`  [fail] ${pkgName}: ${msg}`);
    failed.push(pkgName);
  }
}

console.log(`\n[build:manifests] ${ok} ok, ${failed.length} failed.`);
if (failed.length > 0) {
  console.error(`Failed: ${failed.join(", ")}`);
  process.exit(1);
}

// ---------------------------------------------------------------------------
// Inner extractor: runs once per package when EXTRACT_ENV is set.
// ---------------------------------------------------------------------------

async function runExtractor(pkgName: string): Promise<void> {
  const pkgDir = join(ROOT, "packages", pkgName);
  const pkgJson = JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8")) as {
    name: string;
    version: string;
  };

  const manifest = (await import(pathToFileURL(join(pkgDir, "src", "manifest.ts")).href)) as {
    tools: Array<{
      name: string;
      description: string;
      schema: import("zod").ZodType;
      tags?: string[];
      premium?: boolean;
    }>;
  };

  const { toJSONSchema } = await import("zod");

  // read commit SHA forwarded from the main process.
  const commitSha = process.env[PROVENANCE_COMMIT_ENV] ?? "unknown";

  /** Recursively sort all object keys alphabetically for deterministic output. */
  function sortKeys(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(sortKeys);
    if (value === null || typeof value !== "object") return value;
    const obj = value as Record<string, unknown>;
    return Object.fromEntries(Object.keys(obj).sort().map((k) => [k, sortKeys(obj[k])]));
  }

  const tools = [...manifest.tools]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((t) => {
      const raw = toJSONSchema(t.schema) as Record<string, unknown>;
      delete raw["$schema"]; // envelope carries the contract reference
      const isPremium = t.premium ?? false;
      // apply deterministic scope mapping rule (the scope-mapping rule §4).
      const required_scope = buildRequiredScope(t.name, pkgName, isPremium);
      return sortKeys({
        description: t.description,
        input_schema: raw,
        name: t.name,
        premium: isPremium,
        required_scope,
        tags: t.tags ?? [],
      });
    });

  // top-level provenance field.
  const provenance = { repo: "hugr-toolkits", commit: commitSha };

  const output = sortKeys({
    bundle: pkgName,
    // url is a concrete prod URL when HUGR_PROD_BASE is set, else placeholder.
    endpoint: { auth: "bearer", scheme: "jsonrpc-2.0", url: buildEndpointUrl(pkgName) },
    provenance,
    tool_count: tools.length,
    tools,
    version: pkgJson.version,
  });

  const distDir = join(pkgDir, "dist");
  mkdirSync(distDir, { recursive: true });
  writeFileSync(join(distDir, "manifest.json"), JSON.stringify(output, null, 2) + "\n", "utf8");
}
