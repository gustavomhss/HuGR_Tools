#!/usr/bin/env tsx
/**
 * scripts/obs-bench/runner.ts
 *
 * Orchestrates all 10 BENCH-OBS scenarios sequentially.
 *
 * Usage:
 *   pnpm bench:obs
 *   pnpm tsx scripts/obs-bench/runner.ts
 *   pnpm tsx scripts/obs-bench/runner.ts --only obs01,obs03
 *   pnpm tsx scripts/obs-bench/runner.ts --skip obs10
 */

import { spawn } from "node:child_process";
import { resolve } from "node:path";

const ALL_SCENARIOS = [
  "obs-01-provider-5xx",
  "obs-02-provider-timeout",
  "obs-03-schema-rejection",
  "obs-04-rate-limit",
  "obs-05-auth-failure",
  "obs-06-circuit-breaker",
  "obs-07-cross-package-correlation",
  "obs-08-sink-event-coverage",
  "obs-09-metric-cardinality",
  "obs-10-log-volume-budget",
];

function parseArgs(argv: string[]): { only?: string[]; skip?: string[] } {
  const out: { only?: string[]; skip?: string[] } = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--only" && argv[i + 1]) {
      out.only = argv[++i]!.split(",").map((s) => s.trim());
    } else if (argv[i] === "--skip" && argv[i + 1]) {
      out.skip = argv[++i]!.split(",").map((s) => s.trim());
    }
  }
  return out;
}

interface ScenarioResult {
  name: string;
  ok: boolean;
  durationMs: number;
  tail: string;
  stdout: string;
}

async function runOne(name: string): Promise<ScenarioResult> {
  return new Promise((res) => {
    const scriptPath = resolve(new URL(".", import.meta.url).pathname, "scenarios", `${name}.ts`);
    const t0 = performance.now();
    const proc = spawn("node", ["--import", "tsx/esm", scriptPath], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    proc.stdout?.on("data", (c: Buffer) => {
      const t = c.toString();
      out += t;
      process.stdout.write(t);
    });
    proc.stderr?.on("data", (c: Buffer) => {
      const t = c.toString();
      err += t;
      process.stderr.write(t);
    });
    proc.on("exit", (code) => {
      const durationMs = performance.now() - t0;
      const combined = out + err;
      const tail = combined.slice(-600);
      res({ name, ok: code === 0, durationMs, tail, stdout: out });
    });
  });
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  let scenarios = ALL_SCENARIOS.slice();

  if (args.only) {
    scenarios = scenarios.filter((s) => args.only!.some((o) => s.includes(o)));
  }
  if (args.skip) {
    scenarios = scenarios.filter((s) => !args.skip!.some((o) => s.includes(o)));
  }

  console.log(`[obs-runner] Running ${scenarios.length}/10 scenarios`);
  console.log(`[obs-runner] Started at ${new Date().toISOString()}`);

  const results: ScenarioResult[] = [];

  for (const s of scenarios) {
    console.log(`\n${"═".repeat(72)}`);
    console.log(`▶ ${s}`);
    console.log("═".repeat(72));
    const r = await runOne(s);
    results.push(r);
    const status = r.ok ? "PASS" : "FAIL";
    console.log(`\n[obs-runner] [${status}] ${s} completed in ${(r.durationMs / 1000).toFixed(1)}s`);
  }

  console.log(`\n${"═".repeat(72)}`);
  console.log("BENCH-OBS SUMMARY");
  console.log("═".repeat(72));

  let passed = 0;
  let failed = 0;
  for (const r of results) {
    const status = r.ok ? "PASS" : "FAIL";
    if (r.ok) passed++;
    else failed++;
    console.log(`[${status}] ${r.name.padEnd(42)} ${(r.durationMs / 1000).toFixed(1)}s`);
  }

  console.log("═".repeat(72));
  console.log(`  Total: ${results.length} scenarios | PASS: ${passed} | FAIL: ${failed}`);
  console.log("═".repeat(72));

  if (failed > 0) {
    console.error(`\n[obs-runner] ${failed} scenario(s) failed.`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("[obs-runner] FATAL:", err);
  process.exit(2);
});
