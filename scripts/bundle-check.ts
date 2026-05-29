#!/usr/bin/env tsx
/**
 * : Bundle size validator for all 37 CF Worker packages.
 *
 * Strategy:
 *  1. Try `wrangler deploy --dry-run` and parse "Total Upload: X KiB / gzip: Y KiB"
 *  2. Fall back to esbuild (platform=browser, esm, minify) if wrangler fails.
 *     Uses src/server.ts when available (actual CF Worker entry), otherwise the
 *     wrangler.toml `main` field.
 *
 * CF Worker limits (2026):
 *  - Free plan: 10 MB compressed
 *  - Paid plan: 25 MB compressed
 *  - Yellow warning threshold: 1 MB compressed
 */

import { execSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

const __dirname = dirname(fileURLToPath(import.meta.url));
const WORKTREE_ROOT = resolve(__dirname, "..");
const PACKAGES_DIR = resolve(WORKTREE_ROOT, "packages");
const REPORT_PATH = resolve(__dirname, "bundle-check.md");

// Prefer the main repo's esbuild binary (built native), fallback to worktree.
const ESBUILD_BIN =
  resolve(WORKTREE_ROOT, "../../../node_modules/.bin/esbuild").replace(/\n/g, "") !== ""
    ? (() => {
        const candidate = resolve(WORKTREE_ROOT, "../../../node_modules/.bin/esbuild");
        return existsSync(candidate) ? candidate : null;
      })()
    : null;

const WRANGLER_BIN = (() => {
  const candidate = resolve(WORKTREE_ROOT, "node_modules/wrangler/bin/wrangler.js");
  return existsSync(candidate) ? candidate : null;
})();

// CF limits in bytes
const LIMIT_FREE_GZIP = 10 * 1024 * 1024; // 10 MB
const LIMIT_PAID_GZIP = 25 * 1024 * 1024; // 25 MB
const WARN_GZIP = 1 * 1024 * 1024; // 1 MB — flag for investigation

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface BundleResult {
  pkg: string;
  approach: "wrangler" | "esbuild";
  entryPoint: string;
  rawBytes: number;
  gzipBytes: number;
  status: "OK" | "YELLOW" | "RED_FREE" | "RED_PAID";
  error?: string;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function kb(bytes: number): string {
  return (bytes / 1024).toFixed(1);
}

function mb(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(2);
}

function statusIcon(s: BundleResult["status"]): string {
  switch (s) {
    case "OK": return "✅";
    case "YELLOW": return "⚠️";
    case "RED_FREE": return "❌";
    case "RED_PAID": return "🚨";
  }
}

function computeStatus(gzipBytes: number): BundleResult["status"] {
  if (gzipBytes > LIMIT_PAID_GZIP) return "RED_PAID";
  if (gzipBytes > LIMIT_FREE_GZIP) return "RED_FREE";
  if (gzipBytes > WARN_GZIP) return "YELLOW";
  return "OK";
}

function getWranglerMain(pkgDir: string): string | null {
  const toml = resolve(pkgDir, "wrangler.toml");
  if (!existsSync(toml)) return null;
  const content = readFileSync(toml, "utf-8");
  const match = content.match(/^main\s*=\s*"([^"]+)"/m);
  return match ? match[1] : null;
}

function getEntryPoint(pkgDir: string, wranglerMain: string): string {
  // Prefer src/server.ts as it is the actual CF Worker handler
  const serverTs = resolve(pkgDir, "src/server.ts");
  if (existsSync(serverTs)) return "src/server.ts";
  return wranglerMain;
}

// ---------------------------------------------------------------------------
// Approach 1: Wrangler dry-run
// ---------------------------------------------------------------------------

function tryWrangler(pkgDir: string, pkg: string): { rawKib: number; gzipKib: number } | null {
  if (!WRANGLER_BIN) return null;

  try {
    const result = spawnSync("node", [WRANGLER_BIN, "deploy", "--dry-run", "--outdir", `/tmp/wrangler-bundle-${pkg}`], {
      cwd: pkgDir,
      timeout: 60_000,
      encoding: "utf-8",
      env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
    });

    const output = (result.stdout ?? "") + (result.stderr ?? "");
    // Parse: "Total Upload: 1604.87 KiB / gzip: 325.20 KiB"
    const match = output.match(/Total Upload:\s*([\d.]+)\s*KiB\s*\/\s*gzip:\s*([\d.]+)\s*KiB/);
    if (match) {
      return { rawKib: parseFloat(match[1]), gzipKib: parseFloat(match[2]) };
    }
    return null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Approach 2: esbuild
// ---------------------------------------------------------------------------

function tryEsbuild(entryPath: string, pkg: string): { rawBytes: number; gzipBytes: number } | null {
  if (!ESBUILD_BIN) return null;
  const outfile = `/tmp/esbuild-bundle-${pkg}.js`;

  try {
    const result = spawnSync(
      ESBUILD_BIN,
      [
        entryPath,
        "--bundle",
        "--format=esm",
        "--platform=browser",
        "--target=es2022",
        "--minify",
        `--outfile=${outfile}`,
        "--log-level=error",
      ],
      { timeout: 90_000, encoding: "utf-8" }
    );

    if (result.status !== 0) {
      return null;
    }

    const contents = readFileSync(outfile);
    const compressed = gzipSync(contents, { level: 9 });
    return { rawBytes: contents.length, gzipBytes: compressed.length };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Main bundler
// ---------------------------------------------------------------------------

function bundlePackage(pkg: string): BundleResult {
  const pkgDir = resolve(PACKAGES_DIR, pkg);
  const wranglerMain = getWranglerMain(pkgDir);

  if (!wranglerMain) {
    return {
      pkg,
      approach: "esbuild",
      entryPoint: "?",
      rawBytes: 0,
      gzipBytes: 0,
      status: "OK",
      error: "No wrangler.toml found",
    };
  }

  // --- Try wrangler first ---
  const wranglerResult = tryWrangler(pkgDir, pkg);
  if (wranglerResult) {
    const rawBytes = Math.round(wranglerResult.rawKib * 1024);
    const gzipBytes = Math.round(wranglerResult.gzipKib * 1024);
    return {
      pkg,
      approach: "wrangler",
      entryPoint: wranglerMain,
      rawBytes,
      gzipBytes,
      status: computeStatus(gzipBytes),
    };
  }

  // --- Fall back to esbuild ---
  const effectiveEntry = getEntryPoint(pkgDir, wranglerMain);
  const absoluteEntry = resolve(pkgDir, effectiveEntry);

  const esbuildResult = tryEsbuild(absoluteEntry, pkg);
  if (esbuildResult) {
    return {
      pkg,
      approach: "esbuild",
      entryPoint: effectiveEntry,
      rawBytes: esbuildResult.rawBytes,
      gzipBytes: esbuildResult.gzipBytes,
      status: computeStatus(esbuildResult.gzipBytes),
    };
  }

  return {
    pkg,
    approach: "esbuild",
    entryPoint: effectiveEntry,
    rawBytes: 0,
    gzipBytes: 0,
    status: "OK",
    error: "Both wrangler and esbuild failed",
  };
}

// ---------------------------------------------------------------------------
// Bundle composition analysis (top deps via esbuild metafile)
// ---------------------------------------------------------------------------

function getBundleComposition(pkg: string, entryPath: string): string {
  if (!ESBUILD_BIN) return "N/A";
  const metafile = `/tmp/esbuild-meta-${pkg}.json`;

  try {
    const result = spawnSync(
      ESBUILD_BIN,
      [
        entryPath,
        "--bundle",
        "--format=esm",
        "--platform=browser",
        "--target=es2022",
        "--minify",
        `--outfile=/tmp/esbuild-comp-${pkg}.js`,
        `--metafile=${metafile}`,
        "--log-level=error",
      ],
      { timeout: 90_000, encoding: "utf-8" }
    );

    if (result.status !== 0) return "N/A";

    const meta = JSON.parse(readFileSync(metafile, "utf-8"));
    // bytesInOutput is under outputs[outputFile].inputs, not meta.inputs
    const outputKeys = Object.keys(meta.outputs ?? {});
    if (outputKeys.length === 0) return "N/A";
    const outputInputs = meta.outputs[outputKeys[0]].inputs as Record<string, { bytesInOutput: number }>;

    // Aggregate by top-level package name
    const pkgSizes: Record<string, number> = {};
    for (const [path, info] of Object.entries(outputInputs)) {
      if (!info.bytesInOutput) continue;
      // Extract package name from node_modules/...
      const nm = path.match(/node_modules\/(?:\.pnpm\/)?(@[^/]+\/[^@/]+|[^@/][^/]+)/);
      const name = nm
        ? nm[1].replace(/@[\d.]+$/, "") // strip version suffix from pnpm paths
        : path.split("/").slice(-2).join("/");
      pkgSizes[name] = (pkgSizes[name] ?? 0) + info.bytesInOutput;
    }

    return Object.entries(pkgSizes)
      .sort(([, a], [, b]) => b - a)
      .slice(0, 5)
      .map(([name, bytes]) => `${name} (${kb(bytes)} KB)`)
      .join(", ");
  } catch {
    return "N/A";
  }
}

// ---------------------------------------------------------------------------
// Discover packages
// ---------------------------------------------------------------------------

function findPackagesWithWrangler(): string[] {
  const pkgs: string[] = [];
  try {
    const entries = execSync(`find ${PACKAGES_DIR} -maxdepth 2 -name wrangler.toml -not -path '*/node_modules/*'`, {
      encoding: "utf-8",
    })
      .trim()
      .split("\n")
      .filter(Boolean);

    for (const entry of entries) {
      const pkgDir = dirname(entry);
      const pkg = pkgDir.split("/").pop()!;
      pkgs.push(pkg);
    }
  } catch {
    // fallback
  }
  return pkgs.sort();
}

// ---------------------------------------------------------------------------
// Report generation
// ---------------------------------------------------------------------------

function generateReport(results: BundleResult[], top5: BundleResult[]): string {
  const now = new Date().toISOString().slice(0, 19).replace("T", " ") + " UTC";
  const passed = results.filter((r) => !r.error);
  const failed = results.filter((r) => r.error);
  const overFree = results.filter((r) => r.status === "RED_FREE" || r.status === "RED_PAID");
  const over1mb = results.filter((r) => r.gzipBytes > WARN_GZIP && !r.error);

  let md = `# Bundle Size Report — \n\n`;
  md += `Generated: ${now}  \n`;
  md += `Packages bundled: ${passed.length} / ${results.length}  \n`;
  md += `Approach: wrangler dry-run (primary) + esbuild fallback  \n\n`;

  // Summary table
  md += `## Size Table\n\n`;
  md += `| Package | Raw KB | Gzipped KB | Gzipped MB | CF Free (10 MB) | CF Paid (25 MB) | Status | Approach |\n`;
  md += `|---------|-------:|----------:|-----------:|:---------------:|:---------------:|:------:|----------|\n`;

  for (const r of results) {
    if (r.error) {
      md += `| ${r.pkg} | — | — | — | — | — | ❓ ERROR | — |\n`;
    } else {
      const freePct = ((r.gzipBytes / LIMIT_FREE_GZIP) * 100).toFixed(1);
      const paidPct = ((r.gzipBytes / LIMIT_PAID_GZIP) * 100).toFixed(1);
      md += `| ${r.pkg} | ${kb(r.rawBytes)} | ${kb(r.gzipBytes)} | ${mb(r.gzipBytes)} | ${freePct}% | ${paidPct}% | ${statusIcon(r.status)} ${r.status} | ${r.approach} |\n`;
    }
  }

  // Top 5 by gzipped size
  md += `\n## Top 5 Largest Packages (by gzipped size)\n\n`;
  md += `| Rank | Package | Gzipped KB | % of Free Limit | Approach |\n`;
  md += `|------|---------|----------:|----------------:|----------|\n`;
  top5.forEach((r, i) => {
    const freePct = ((r.gzipBytes / LIMIT_FREE_GZIP) * 100).toFixed(1);
    md += `| ${i + 1} | ${r.pkg} | ${kb(r.gzipBytes)} | ${freePct}% | ${r.approach} |\n`;
  });

  // Bundle composition for top 5
  md += `\n## Bundle Composition — Top 5\n\n`;
  for (const r of top5) {
    const pkgDir = resolve(PACKAGES_DIR, r.pkg);
    const wranglerMain = getWranglerMain(pkgDir) ?? "src/server.ts";
    const effectiveEntry = getEntryPoint(pkgDir, wranglerMain);
    const absoluteEntry = resolve(pkgDir, effectiveEntry);

    process.stdout.write(`  Analyzing composition: ${r.pkg}...`);
    const composition = getBundleComposition(r.pkg, absoluteEntry);
    process.stdout.write(` done\n`);

    md += `### ${r.pkg} (${kb(r.gzipBytes)} KB gzipped)\n`;
    md += `Top deps by bytes in output: ${composition}\n\n`;
  }

  // Warnings
  if (over1mb.length > 0) {
    md += `## ⚠️ Packages Exceeding 1 MB Gzipped (worth investigating)\n\n`;
    for (const r of over1mb) {
      md += `- **${r.pkg}**: ${kb(r.gzipBytes)} KB gzipped (${mb(r.gzipBytes)} MB)\n`;
    }
    md += "\n";
  }

  if (overFree.length > 0) {
    md += `## ❌ Deploy Blockers (> 10 MB gzipped)\n\n`;
    for (const r of overFree) {
      md += `- **${r.pkg}**: ${mb(r.gzipBytes)} MB gzipped\n`;
    }
    md += "\n";
  }

  if (failed.length > 0) {
    md += `## ❓ Build Failures\n\n`;
    for (const r of failed) {
      md += `- **${r.pkg}**: ${r.error}\n`;
    }
    md += "\n";
  }

  // Footnotes
  md += `## Notes\n\n`;
  md += `- **CF limits (2026)**: 10 MB compressed (free), 25 MB compressed (paid)\n`;
  md += `- **Wrangler approach**: \`wrangler deploy --dry-run\` — uses wrangler's internal esbuild, parses "Total Upload" line\n`;
  md += `- **esbuild approach**: direct \`esbuild --bundle --format=esm --platform=browser --target=es2022 --minify\`, entry point prefers \`src/server.ts\` (actual CF Worker handler)\n`;
  md += `- **Yellow (⚠️)**: gzipped > 1 MB — not a blocker but worth monitoring\n`;
  md += `- Packages with wrangler.toml \`main = src/index.ts\` but a \`src/server.ts\` present use \`server.ts\` for esbuild (it is the actual \`fetch\` handler)\n`;

  return md;
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

async function main() {
  console.log(" Bundle Size Validator");
  console.log("============================");
  console.log(`Worktree: ${WORKTREE_ROOT}`);
  console.log(`Wrangler: ${WRANGLER_BIN ?? "NOT FOUND"}`);
  console.log(`esbuild:  ${ESBUILD_BIN ?? "NOT FOUND"}`);
  console.log("");

  const packages = findPackagesWithWrangler();
  console.log(`Found ${packages.length} packages with wrangler.toml`);
  console.log("");

  const results: BundleResult[] = [];

  for (const pkg of packages) {
    process.stdout.write(`  Bundling ${pkg.padEnd(25)}...`);
    const result = bundlePackage(pkg);
    results.push(result);

    if (result.error) {
      process.stdout.write(` ERROR: ${result.error}\n`);
    } else {
      process.stdout.write(
        ` ${result.approach.padEnd(8)} raw=${kb(result.rawBytes).padStart(8)} KB  gzip=${kb(result.gzipBytes).padStart(8)} KB  ${result.status}\n`
      );
    }
  }

  console.log("");
  console.log("Generating bundle composition for top 5...");

  // Top 5 by gzip size (excluding failures)
  const top5 = [...results]
    .filter((r) => !r.error)
    .sort((a, b) => b.gzipBytes - a.gzipBytes)
    .slice(0, 5);

  const report = generateReport(results, top5);
  writeFileSync(REPORT_PATH, report, "utf-8");

  console.log("");
  console.log(`Report written to: ${REPORT_PATH}`);
  console.log("");

  // Summary
  const successful = results.filter((r) => !r.error);
  const byWrangler = successful.filter((r) => r.approach === "wrangler");
  const byEsbuild = successful.filter((r) => r.approach === "esbuild");
  const failures = results.filter((r) => r.error);
  const overLimit = results.filter((r) => r.status === "RED_FREE" || r.status === "RED_PAID");
  const over1mb = results.filter((r) => r.gzipBytes > WARN_GZIP && !r.error);

  console.log("SUMMARY");
  console.log("-------");
  console.log(`Packages bundled: ${successful.length} / ${results.length}`);
  console.log(`  via wrangler:   ${byWrangler.length}`);
  console.log(`  via esbuild:    ${byEsbuild.length}`);
  console.log(`  failures:       ${failures.length}`);
  console.log("");
  console.log(`Over 10 MB (free limit): ${overLimit.length === 0 ? "none" : overLimit.map((r) => r.pkg).join(", ")}`);
  console.log(`Over 1 MB (yellow zone): ${over1mb.length === 0 ? "none" : over1mb.map((r) => r.pkg).join(", ")}`);
  console.log("");

  const largest = [...successful].sort((a, b) => b.gzipBytes - a.gzipBytes)[0];
  if (largest) {
    console.log(`Largest (gzipped): ${largest.pkg} — ${kb(largest.gzipBytes)} KB (${mb(largest.gzipBytes)} MB)`);
  }

  console.log("");
  console.log("Top 5 by gzipped size:");
  top5.forEach((r, i) => {
    const pct = ((r.gzipBytes / LIMIT_FREE_GZIP) * 100).toFixed(1);
    console.log(`  ${i + 1}. ${r.pkg.padEnd(25)} ${kb(r.gzipBytes).padStart(8)} KB  (${pct}% of free limit)`);
  });
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
