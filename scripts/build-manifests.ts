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
 * - endpoint.url is a placeholder filled by the deploy script at deploy time.
 */

import { execFileSync } from "node:child_process";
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

const packageNames = readdirSync(PACKAGES_DIR, { withFileTypes: true })
  .filter(
    (e) =>
      e.isDirectory() &&
      !SKIP.has(e.name) &&
      existsSync(join(PACKAGES_DIR, e.name, "src", "manifest.ts"))
  )
  .map((e) => e.name)
  .sort();

console.log(`[build:manifests] ${packageNames.length} packages to process.`);

let ok = 0;
const failed: string[] = [];
const scriptPath = fileURLToPath(import.meta.url);

for (const pkgName of packageNames) {
  try {
    execFileSync(TSX, ["--loader", loaderPath, scriptPath], {
      cwd: ROOT,
      env: { ...process.env, [EXTRACT_ENV]: pkgName },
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
      return sortKeys({
        description: t.description,
        input_schema: raw,
        name: t.name,
        premium: t.premium ?? false,
        tags: t.tags ?? [],
      });
    });

  const output = sortKeys({
    bundle: pkgName,
    endpoint: { auth: "bearer", scheme: "jsonrpc-2.0", url: "<populated at deploy time>" },
    tool_count: tools.length,
    tools,
    version: pkgJson.version,
  });

  const distDir = join(pkgDir, "dist");
  mkdirSync(distDir, { recursive: true });
  writeFileSync(join(distDir, "manifest.json"), JSON.stringify(output, null, 2) + "\n", "utf8");
}
