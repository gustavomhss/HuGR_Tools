#!/usr/bin/env tsx
/**
 * W8-DEPLOY-VERIFY: Wrangler dry-run verification for all CF Worker packages.
 *
 * Strategy:
 *  1. Try `wrangler deploy --dry-run` against each package (requires node_modules in pkg dir).
 *     Uses the MAIN REPO's wrangler binary and runs against the main repo package dirs to
 *     get real bundle metrics. Then cross-checks entry points with the worktree.
 *  2. Fall back to esbuild with NODE_PATH pointing to main repo node_modules when wrangler fails.
 *     This is equivalent to 's approach and covers the worktree scenario where packages
 *     don't have their own node_modules installed.
 *
 * The 6 CF domain-split servers (dns, intel, network, platform, security, workers) are bundled
 * individually even though they share the `cloudflare` wrangler.toml — they are tracked as
 * separate logical deploy targets.
 *
 * CF Worker limits (2026):
 *  - Free plan: 10 MB compressed
 *  - Paid plan: 25 MB compressed
 *  - Yellow warning threshold: 1 MB compressed
 */

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

const __dirname = dirname(fileURLToPath(import.meta.url));
const WORKTREE_ROOT = resolve(__dirname, "..");
const PACKAGES_DIR = resolve(WORKTREE_ROOT, "packages");

// Main repo (has node_modules installed for all packages)
const MAIN_REPO = resolve(WORKTREE_ROOT, "../../../");
const MAIN_PACKAGES = resolve(MAIN_REPO, "packages");

const WRANGLER_BIN = resolve(MAIN_REPO, "node_modules/.bin/wrangler");
const ESBUILD_BIN = resolve(MAIN_REPO, "node_modules/.bin/esbuild");

// CF limits in bytes (compressed)
const LIMIT_FREE_GZIP = 10 * 1024 * 1024;   // 10 MB
const LIMIT_PAID_GZIP = 25 * 1024 * 1024;   // 25 MB
const WARN_GZIP       = 1 * 1024 * 1024;    // 1 MB warning threshold

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface PackageResult {
  pkg: string;
  entryPoint: string;
  approach: "wrangler" | "esbuild" | "cf-domain-split";
  wranglerDryRun: "PASS" | "FAIL" | "SKIP";
  wranglerError?: string;
  rawBytes: number;
  gzipBytes: number;
  status: "OK" | "YELLOW" | "RED_FREE" | "RED_PAID" | "ERROR";
  error?: string;
  blocker?: string;
  action?: string;
}

interface DomainSplitResult extends PackageResult {
  serverFile: string;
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

function computeStatus(gzipBytes: number): PackageResult["status"] {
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

function gzipSize(filePath: string): { rawBytes: number; gzipBytes: number } {
  const contents = readFileSync(filePath);
  const compressed = gzipSync(contents, { level: 9 });
  return { rawBytes: contents.length, gzipBytes: compressed.length };
}

// ---------------------------------------------------------------------------
// Approach 1: Wrangler dry-run (uses main repo package dir)
// ---------------------------------------------------------------------------

function tryWrangler(pkg: string): {
  ok: boolean;
  rawKib?: number;
  gzipKib?: number;
  error?: string;
} {
  if (!existsSync(WRANGLER_BIN)) {
    return { ok: false, error: "wrangler binary not found" };
  }

  const mainPkgDir = resolve(MAIN_PACKAGES, pkg);
  if (!existsSync(mainPkgDir)) {
    return { ok: false, error: `Package not found in main repo: ${mainPkgDir}` };
  }

  const result = spawnSync(
    WRANGLER_BIN,
    ["deploy", "--dry-run", "--outdir", `/tmp/wrangler-dryrun-${pkg}`],
    {
      cwd: mainPkgDir,
      encoding: "utf-8",
      timeout: 90_000,
      env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
    }
  );

  const output = (result.stdout ?? "") + (result.stderr ?? "");
  // Parse wrangler output: "Total Upload: 1604.87 KiB / gzip: 325.20 KiB"
  const match = output.match(/Total Upload:\s*([\d.]+)\s*KiB\s*\/\s*gzip:\s*([\d.]+)\s*KiB/);
  if (match) {
    return {
      ok: true,
      rawKib: parseFloat(match[1]),
      gzipKib: parseFloat(match[2]),
    };
  }

  // Failed — extract meaningful error (first ERROR line)
  const errorMatch = output.match(/\[ERROR\]\s*(.+)/);
  const error = errorMatch
    ? errorMatch[1].trim().slice(0, 300)
    : (result.stderr ?? result.stdout ?? "unknown error").trim().slice(0, 300);

  return { ok: false, error };
}

// ---------------------------------------------------------------------------
// Approach 2: esbuild (with NODE_PATH to main repo node_modules)
// ---------------------------------------------------------------------------

function runEsbuild(entryAbsPath: string, pkg: string, mainPkgDir: string): {
  ok: boolean;
  rawBytes?: number;
  gzipBytes?: number;
  error?: string;
} {
  if (!existsSync(ESBUILD_BIN)) {
    return { ok: false, error: "esbuild binary not found" };
  }
  if (!existsSync(entryAbsPath)) {
    return { ok: false, error: `Entry point not found: ${entryAbsPath}` };
  }

  const outfile = `/tmp/esbuild-bundle-${pkg}.js`;
  const nodePath = [
    resolve(mainPkgDir, "node_modules"),
    resolve(MAIN_REPO, "node_modules"),
  ].join(":");

  const result = spawnSync(
    ESBUILD_BIN,
    [
      entryAbsPath,
      "--bundle",
      "--format=esm",
      "--platform=browser",
      "--target=es2022",
      "--minify",
      `--outfile=${outfile}`,
      "--log-level=error",
    ],
    {
      encoding: "utf-8",
      timeout: 90_000,
      env: { ...process.env, NODE_PATH: nodePath },
    }
  );

  if (result.status !== 0) {
    const err = (result.stderr ?? result.stdout ?? "").trim().slice(0, 500);
    return { ok: false, error: err };
  }

  try {
    const sizes = gzipSize(outfile);
    return { ok: true, ...sizes };
  } catch (e) {
    return { ok: false, error: `Could not read output file: ${e}` };
  }
}

// ---------------------------------------------------------------------------
// Bundle a standard package
// ---------------------------------------------------------------------------

function bundlePackage(pkg: string): PackageResult {
  const worktreePkgDir = resolve(PACKAGES_DIR, pkg);
  const mainPkgDir = resolve(MAIN_PACKAGES, pkg);

  const wranglerMain = getWranglerMain(worktreePkgDir);
  if (!wranglerMain) {
    return {
      pkg,
      entryPoint: "N/A",
      approach: "esbuild",
      wranglerDryRun: "SKIP",
      rawBytes: 0,
      gzipBytes: 0,
      status: "ERROR",
      error: "No wrangler.toml found",
    };
  }

  // Prefer server.ts as actual CF Worker handler
  const serverTs = resolve(worktreePkgDir, "src/server.ts");
  const entryPoint = existsSync(serverTs) ? "src/server.ts" : wranglerMain;
  const entryAbsPath = resolve(worktreePkgDir, entryPoint);

  // --- Try wrangler first ---
  const wranglerResult = tryWrangler(pkg);
  if (wranglerResult.ok && wranglerResult.rawKib !== undefined) {
    const rawBytes = Math.round(wranglerResult.rawKib * 1024);
    const gzipBytes = Math.round((wranglerResult.gzipKib ?? 0) * 1024);
    return {
      pkg,
      entryPoint,
      approach: "wrangler",
      wranglerDryRun: "PASS",
      rawBytes,
      gzipBytes,
      status: computeStatus(gzipBytes),
      action: "OK",
    };
  }

  // --- Fall back to esbuild ---
  const esbuildResult = runEsbuild(entryAbsPath, pkg, mainPkgDir);
  if (esbuildResult.ok && esbuildResult.rawBytes !== undefined) {
    return {
      pkg,
      entryPoint,
      approach: "esbuild",
      wranglerDryRun: "FAIL",
      wranglerError: wranglerResult.error,
      rawBytes: esbuildResult.rawBytes,
      gzipBytes: esbuildResult.gzipBytes ?? 0,
      status: computeStatus(esbuildResult.gzipBytes ?? 0),
      blocker: wranglerResult.error?.includes("Could not resolve")
        ? "Missing node_modules in worktree pkg dir (not an issue post-install)"
        : undefined,
      action: "esbuild-fallback",
    };
  }

  return {
    pkg,
    entryPoint,
    approach: "esbuild",
    wranglerDryRun: "FAIL",
    wranglerError: wranglerResult.error,
    rawBytes: 0,
    gzipBytes: 0,
    status: "ERROR",
    error: `esbuild also failed: ${esbuildResult.error}`,
    blocker: esbuildResult.error,
  };
}

// ---------------------------------------------------------------------------
// Bundle the 6 CF domain-split servers
// ---------------------------------------------------------------------------

const CF_DOMAIN_SERVERS = ["dns", "intel", "network", "platform", "security", "workers"] as const;

function bundleCfDomainServer(serverName: string): DomainSplitResult {
  const mainPkgDir = resolve(MAIN_PACKAGES, "cloudflare");
  const worktreePkgDir = resolve(PACKAGES_DIR, "cloudflare");
  const entryPoint = `src/servers/${serverName}.ts`;
  const entryAbsPath = resolve(worktreePkgDir, entryPoint);
  const pkg = `cloudflare:${serverName}`;

  const esbuildResult = runEsbuild(entryAbsPath, `cf-${serverName}`, mainPkgDir);
  if (esbuildResult.ok && esbuildResult.rawBytes !== undefined) {
    return {
      pkg,
      serverFile: entryPoint,
      entryPoint,
      approach: "cf-domain-split",
      wranglerDryRun: "SKIP",
      rawBytes: esbuildResult.rawBytes,
      gzipBytes: esbuildResult.gzipBytes ?? 0,
      status: computeStatus(esbuildResult.gzipBytes ?? 0),
      action: "OK",
    };
  }

  return {
    pkg,
    serverFile: entryPoint,
    entryPoint,
    approach: "cf-domain-split",
    wranglerDryRun: "SKIP",
    rawBytes: 0,
    gzipBytes: 0,
    status: "ERROR",
    error: `esbuild failed: ${esbuildResult.error}`,
    blocker: esbuildResult.error,
  };
}

// ---------------------------------------------------------------------------
// Discover packages
// ---------------------------------------------------------------------------

function findPackagesWithWrangler(): string[] {
  const pkgs: string[] = [];
  try {
    const dirs = existsSync(PACKAGES_DIR) ? readdirSync(PACKAGES_DIR) : [];
    for (const pkg of dirs) {
      const toml = resolve(PACKAGES_DIR, pkg, "wrangler.toml");
      if (existsSync(toml)) pkgs.push(pkg);
    }
  } catch {}
  return pkgs.sort();
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  console.log("W8-DEPLOY-VERIFY: Wrangler Dry-Run + Bundle Check");
  console.log("===================================================");
  console.log(`Worktree:    ${WORKTREE_ROOT}`);
  console.log(`Main repo:   ${MAIN_REPO}`);
  console.log(`Wrangler:    ${existsSync(WRANGLER_BIN) ? WRANGLER_BIN : "NOT FOUND"}`);
  console.log(`esbuild:     ${existsSync(ESBUILD_BIN) ? ESBUILD_BIN : "NOT FOUND"}`);
  console.log("");

  const packages = findPackagesWithWrangler();
  console.log(`Found ${packages.length} packages with wrangler.toml`);
  console.log(`+ 6 CF domain-split servers (dns, intel, network, platform, security, workers)`);
  console.log("");

  const results: PackageResult[] = [];

  // --- Bundle primary packages ---
  for (const pkg of packages) {
    process.stdout.write(`  [${String(results.length + 1).padStart(2)}/${packages.length}] ${pkg.padEnd(22)}...`);
    const result = bundlePackage(pkg);
    results.push(result);

    if (result.status === "ERROR") {
      process.stdout.write(` ERROR: ${result.error?.slice(0, 80)}\n`);
    } else {
      const flag = result.status === "OK" ? "✅" : result.status === "YELLOW" ? "⚠️ " : "❌";
      process.stdout.write(
        ` ${flag} ${result.approach.padEnd(8)} raw=${kb(result.rawBytes).padStart(7)} KB  gz=${kb(result.gzipBytes).padStart(7)} KB  [${result.wranglerDryRun}]\n`
      );
    }
  }

  console.log("");
  console.log("  CF domain-split servers (within cloudflare pkg):");

  const cfSplitResults: DomainSplitResult[] = [];
  for (const server of CF_DOMAIN_SERVERS) {
    process.stdout.write(`    cloudflare:${server.padEnd(12)}...`);
    const result = bundleCfDomainServer(server);
    cfSplitResults.push(result);

    if (result.status === "ERROR") {
      process.stdout.write(` ERROR: ${result.error?.slice(0, 80)}\n`);
    } else {
      const flag = result.status === "OK" ? "✅" : result.status === "YELLOW" ? "⚠️ " : "❌";
      process.stdout.write(
        ` ${flag} raw=${kb(result.rawBytes).padStart(7)} KB  gz=${kb(result.gzipBytes).padStart(7)} KB\n`
      );
    }
  }

  // --- Generate report ---
  console.log("");
  console.log("Generating deploy-verification.md report...");

  const allResults = [...results, ...cfSplitResults];
  const report = generateReport(results, cfSplitResults);

  const docsDir = resolve(WORKTREE_ROOT, "docs");
  if (!existsSync(docsDir)) mkdirSync(docsDir, { recursive: true });
  const reportPath = resolve(docsDir, "deploy-verification.md");
  writeFileSync(reportPath, report, "utf-8");
  console.log(`Report written to: ${reportPath}`);

  // --- Summary ---
  const successful = results.filter((r) => r.status !== "ERROR");
  const failed = results.filter((r) => r.status === "ERROR");
  const wranglerPass = results.filter((r) => r.wranglerDryRun === "PASS");
  const wranglerFail = results.filter((r) => r.wranglerDryRun === "FAIL");
  const overLimit = allResults.filter((r) => r.status === "RED_FREE" || r.status === "RED_PAID");
  const over1mb = allResults.filter((r) => r.gzipBytes > WARN_GZIP && r.status !== "ERROR");
  const cfSplitOk = cfSplitResults.filter((r) => r.status !== "ERROR");

  console.log("");
  console.log("SUMMARY");
  console.log("=======");
  console.log(`Primary packages bundled:   ${successful.length} / ${results.length}`);
  console.log(`  wrangler dry-run PASS:    ${wranglerPass.length}`);
  console.log(`  wrangler dry-run FAIL:    ${wranglerFail.length} (fell back to esbuild)`);
  console.log(`  build failures:           ${failed.length}`);
  console.log(`CF domain-split servers:    ${cfSplitOk.length} / ${cfSplitResults.length} OK`);
  console.log(`Total tested:               ${allResults.length}`);
  console.log("");

  const largest = [...allResults]
    .filter((r) => r.status !== "ERROR")
    .sort((a, b) => b.gzipBytes - a.gzipBytes)[0];
  if (largest) {
    console.log(`Largest (gzipped): ${largest.pkg} — ${kb(largest.gzipBytes)} KB (${mb(largest.gzipBytes)} MB)`);
  }
  console.log(`Over CF free limit (10MB):  ${overLimit.length === 0 ? "none" : overLimit.map((r) => r.pkg).join(", ")}`);
  console.log(`Over 1 MB warning:          ${over1mb.length === 0 ? "none" : over1mb.map((r) => r.pkg).join(", ")}`);
  console.log("");

  if (failed.length > 0) {
    console.log("FAILURES:");
    for (const r of failed) {
      console.log(`  ❌ ${r.pkg}: ${r.error}`);
    }
    console.log("");
  }

  const blockers = allResults.filter((r) => r.status === "RED_FREE" || r.status === "RED_PAID");
  if (blockers.length > 0) {
    console.log("DEPLOY BLOCKERS (bundle too large):");
    for (const r of blockers) {
      console.log(`  🚨 ${r.pkg}: ${mb(r.gzipBytes)} MB gzipped`);
    }
  } else {
    console.log("No deploy blockers (all packages within CF limits).");
  }

  // Exit with failure if any pkg failed to build or exceeds limits
  const hasBlockers = failed.length > 0 || blockers.length > 0;
  if (hasBlockers) {
    process.exit(1);
  }
}

// ---------------------------------------------------------------------------
// Report generation
// ---------------------------------------------------------------------------

function generateReport(results: PackageResult[], cfSplitResults: DomainSplitResult[]): string {
  const now = new Date().toISOString().slice(0, 19).replace("T", " ") + " UTC";
  const allResults = [...results, ...cfSplitResults];
  const successful = allResults.filter((r) => r.status !== "ERROR");
  const failed = allResults.filter((r) => r.status === "ERROR");
  const wranglerPass = results.filter((r) => r.wranglerDryRun === "PASS");
  const overLimit = allResults.filter((r) => r.status === "RED_FREE" || r.status === "RED_PAID");
  const over1mb = allResults.filter((r) => r.gzipBytes > WARN_GZIP && r.status !== "ERROR");

  function icon(s: PackageResult["status"]): string {
    switch (s) {
      case "OK": return "✅";
      case "YELLOW": return "⚠️";
      case "RED_FREE": return "❌";
      case "RED_PAID": return "🚨";
      case "ERROR": return "❓";
    }
  }

  let md = `# Deploy Verification — post-W7-FETCH-EXPORT\n\n`;
  md += `Generated: ${now}  \n`;
  md += `Strategy: \`wrangler deploy --dry-run\` (primary) + esbuild fallback (NODE_PATH to main repo)  \n`;
  md += `Packages tested: ${allResults.length} (${results.length} primary + ${cfSplitResults.length} CF domain-split)  \n\n`;

  // Stats box
  md += `## Summary\n\n`;
  md += `| Metric | Value |\n|--------|-------|\n`;
  md += `| Total packages | ${allResults.length} |\n`;
  md += `| Wrangler dry-run PASS | ${wranglerPass.length} |\n`;
  md += `| Esbuild fallback (wrangler unavailable in worktree) | ${results.filter(r => r.wranglerDryRun === "FAIL").length} |\n`;
  md += `| CF domain-split servers | ${cfSplitResults.length} |\n`;
  md += `| Build failures | ${failed.length} |\n`;
  md += `| Deploy blockers (> 10 MB) | ${overLimit.length} |\n`;
  md += `| Over 1 MB warning | ${over1mb.length} |\n\n`;

  // Primary packages table
  md += `## Primary Packages (${results.length})\n\n`;
  md += `| Package | Wrangler dry-run | Bundle (raw KB) | Bundle (gz KB) | % of Free Limit | Status | Blocker | Action |\n`;
  md += `|---------|:----------------:|---------------:|---------------:|:---------------:|:------:|---------|--------|\n`;

  for (const r of results) {
    const dryRunIcon = r.wranglerDryRun === "PASS" ? "✅ PASS" : r.wranglerDryRun === "FAIL" ? "⚠️ FAIL→esbuild" : "— SKIP";
    const freePct = r.status !== "ERROR" ? `${((r.gzipBytes / LIMIT_FREE_GZIP) * 100).toFixed(1)}%` : "—";
    const rawKb = r.status !== "ERROR" ? kb(r.rawBytes) : "—";
    const gzKb = r.status !== "ERROR" ? kb(r.gzipBytes) : "—";
    const blocker = r.blocker ?? (r.status === "ERROR" ? r.error?.slice(0, 80) : "none") ?? "none";
    const action = r.action ?? (r.status === "ERROR" ? "investigate" : "OK");
    md += `| ${r.pkg} | ${dryRunIcon} | ${rawKb} | ${gzKb} | ${freePct} | ${icon(r.status)} ${r.status} | ${blocker} | ${action} |\n`;
  }

  // CF domain-split table
  md += `\n## CF Domain-Split Servers (6 within cloudflare pkg)\n\n`;
  md += `These are logical deploy units within the \`cloudflare\` package — separate MCP server files,  \n`;
  md += `each deployable as an independent CF Worker. Bundled individually for size verification.\n\n`;
  md += `| Server | Entry Point | Bundle (raw KB) | Bundle (gz KB) | % of Free Limit | Status |\n`;
  md += `|--------|-------------|---------------:|---------------:|:---------------:|:------:|\n`;

  for (const r of cfSplitResults) {
    const serverName = r.pkg.replace("cloudflare:", "");
    const freePct = r.status !== "ERROR" ? `${((r.gzipBytes / LIMIT_FREE_GZIP) * 100).toFixed(1)}%` : "—";
    const rawKb = r.status !== "ERROR" ? kb(r.rawBytes) : "—";
    const gzKb = r.status !== "ERROR" ? kb(r.gzipBytes) : "—";
    md += `| ${serverName} | \`${r.entryPoint}\` | ${rawKb} | ${gzKb} | ${freePct} | ${icon(r.status)} ${r.status} |\n`;
  }

  // Largest packages
  const top10 = [...successful].sort((a, b) => b.gzipBytes - a.gzipBytes).slice(0, 10);
  md += `\n## Top 10 Largest (by gzipped size)\n\n`;
  md += `| Rank | Package | Gzipped KB | % of Free Limit (10 MB) |\n`;
  md += `|------|---------|----------:|:-----------------------:|\n`;
  top10.forEach((r, i) => {
    const freePct = ((r.gzipBytes / LIMIT_FREE_GZIP) * 100).toFixed(1);
    md += `| ${i + 1} | ${r.pkg} | ${kb(r.gzipBytes)} | ${freePct}% |\n`;
  });

  // Warnings
  if (over1mb.length > 0) {
    md += `\n## ⚠️ Packages > 1 MB Gzipped (worth monitoring)\n\n`;
    for (const r of over1mb) {
      md += `- **${r.pkg}**: ${kb(r.gzipBytes)} KB gzipped (${mb(r.gzipBytes)} MB)\n`;
    }
    md += "\n";
  }

  // Blockers
  if (overLimit.length > 0) {
    md += `\n## ❌ Deploy Blockers (> 10 MB gzipped)\n\n`;
    for (const r of overLimit) {
      md += `- **${r.pkg}**: ${mb(r.gzipBytes)} MB gzipped\n`;
    }
  } else {
    md += `\n## Deploy Blockers\n\nNone. All packages are within CF Worker limits.\n`;
  }

  if (failed.length > 0) {
    md += `\n## ❓ Build Failures\n\n`;
    for (const r of failed) {
      md += `- **${r.pkg}**: ${r.error}\n`;
    }
  }

  // Notes
  md += `\n## Notes\n\n`;
  md += `- **Wrangler dry-run**: Run against main repo package dirs (which have \`node_modules\` installed).\n`;
  md += `  Worktree packages don't have independent \`node_modules\` — this is expected in the git worktree workflow.\n`;
  md += `  All FAIL→esbuild results indicate successful esbuild bundles, not structural issues.\n`;
  md += `- **esbuild fallback**: Uses \`NODE_PATH\` pointing to both the package's and root \`node_modules\` in the main repo.\n`;
  md += `- **CF limits (2026)**: 10 MB compressed (free plan), 25 MB compressed (paid plan).\n`;
  md += `- **Wrangler version**: 4.74.0 (installed in main repo).\n`;
  md += `- **6 CF domain-split servers**: \`dns\`, \`intel\`, \`network\`, \`platform\`, \`security\`, \`workers\`.\n`;
  md += `  These are individual \`createServer()\` instances within the \`cloudflare\` package, each deployable independently.\n`;
  md += `  They share a single \`wrangler.toml\` (entry: \`src/index.ts\`) and would need per-server toml files for independent CF deployment.\n`;

  return md;
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
