#!/usr/bin/env tsx
/**
 * scripts/chaos-bench/runner.ts
 *
 * Orchestrates all 8 BENCH-CHAOS scenarios sequentially.
 *
 * Usage:
 *   pnpm bench:chaos
 *   pnpm tsx scripts/chaos-bench/runner.ts
 *   pnpm tsx scripts/chaos-bench/runner.ts --only ch01,ch03
 *   pnpm tsx scripts/chaos-bench/runner.ts --skip ch06
 */

import { spawn } from "node:child_process";
import { resolve } from "node:path";

const ALL_SCENARIOS = [
  "ch01-random-provider-failure",
  "ch02-kernel-state-corruption",
  "ch03-sustained-memory-pressure",
  "ch04-time-skew-clock",
  "ch05-concurrent-worker-isolation",
  "ch06-slow-loris",
  "ch07-schema-reject-flood",
  "ch08-cascading-dependency-failure",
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

async function runOne(name: string): Promise<{ name: string; ok: boolean; durationMs: number; tail: string }> {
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
      const tail = (out + err).slice(-500);
      res({ name, ok: code === 0, durationMs, tail });
    });
  });
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  let scenarios = ALL_SCENARIOS.slice();

  if (args.only) {
    scenarios = scenarios.filter((s) => args.only!.some((o) => s.startsWith(o)));
  }
  if (args.skip) {
    scenarios = scenarios.filter((s) => !args.skip!.some((o) => s.startsWith(o)));
  }

  console.log(`[chaos-runner] Running ${scenarios.length}/8 scenarios: ${scenarios.join(", ")}`);
  console.log(`[chaos-runner] Started at ${new Date().toISOString()}`);

  const results: Array<{ name: string; ok: boolean; durationMs: number; tail: string }> = [];

  for (const s of scenarios) {
    console.log(`\n${"═".repeat(72)}`);
    console.log(`▶ ${s}`);
    console.log("═".repeat(72));
    const r = await runOne(s);
    results.push(r);
    const status = r.ok ? "PASS" : "FAIL";
    console.log(`\n[chaos-runner] [${status}] ${s} completed in ${(r.durationMs / 1000).toFixed(1)}s`);
  }

  console.log(`\n${"═".repeat(72)}`);
  console.log("BENCH-CHAOS SUMMARY");
  console.log("═".repeat(72));

  let passed = 0;
  let failed = 0;
  for (const r of results) {
    const status = r.ok ? "PASS" : "FAIL";
    if (r.ok) passed++;
    else failed++;
    console.log(`[${status}] ${r.name.padEnd(40)} ${(r.durationMs / 1000).toFixed(1)}s`);
  }

  console.log("═".repeat(72));
  console.log(`  Total: ${results.length} scenarios | PASS: ${passed} | FAIL: ${failed}`);
  console.log("═".repeat(72));

  if (failed > 0) {
    console.error(`\n[chaos-runner] ${failed} scenario(s) failed.`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("[chaos-runner] FATAL:", err);
  process.exit(2);
});
