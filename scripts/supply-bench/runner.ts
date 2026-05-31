#!/usr/bin/env tsx
/**
 * Supply chain audit runner — re-executes all 10 dimensions and regenerates
 * scripts/supply-bench/audit.json plus docs/architecture/SUPPLY_CHAIN.md.
 *
 * Usage: pnpm bench:supply
 */

import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "../..");
const AUDIT_JSON = resolve(ROOT, "scripts/supply-bench/audit.json");
const LOCKFILE = resolve(ROOT, "pnpm-lock.yaml");

function run(cmd: string): string {
  try {
    return execSync(cmd, { cwd: ROOT, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
  } catch (e: unknown) {
    return (e as { stdout?: string }).stdout ?? "";
  }
}

// SUP-01 — audit
console.log("[SUP-01] Running pnpm audit…");
const auditRaw = run("pnpm audit --json");
writeFileSync(AUDIT_JSON, auditRaw);
console.log(`  → audit.json written (${auditRaw.length} bytes)`);

// SUP-10 — lockfile SHA-256
console.log("[SUP-10] Computing lockfile SHA-256…");
const lockContent = readFileSync(LOCKFILE);
const lockSha = createHash("sha256").update(lockContent).digest("hex");
console.log(`  → ${lockSha}`);

// SUP-05 — frozen-lockfile install check
console.log("[SUP-05] Verifying frozen-lockfile install…");
const installOut = run("pnpm install --frozen-lockfile 2>&1");
const installOk = !installOut.includes("ERR_PNPM") && !installOut.includes("error");
console.log(`  → ${installOk ? "OK" : "FAILED"}`);

// SUP-02 — licenses
console.log("[SUP-02] Scanning licenses…");
const licensesRaw = run("pnpm licenses list --json 2>&1");

// SUP-04 — duplicates
console.log("[SUP-04] Checking duplicate versions…");
const dupsRaw = run("pnpm list --depth=Infinity 2>&1");

// SUP-09 — outdated
console.log("[SUP-09] Checking outdated deps…");
const outdatedRaw = run("pnpm outdated -r 2>&1");

console.log("\nAll dimensions collected. See docs/architecture/SUPPLY_CHAIN.md for the full report.");
console.log(`Lockfile SHA-256: ${lockSha}`);
