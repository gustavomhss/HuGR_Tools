#!/usr/bin/env tsx
/**
 * Run all BENCH-EVIL-2 scenarios (s11..s20) sequentially.
 *
 * Each scenario boots its own worker-host subprocess on its own port so
 * we never share state between scenarios. S11 (5-min soak) takes longest.
 *
 * Usage:
 *   pnpm tsx scripts/load-test/run-all-2.ts
 *   pnpm tsx scripts/load-test/run-all-2.ts --only s11,s12
 *   pnpm tsx scripts/load-test/run-all-2.ts --skip s11
 *   pnpm bench:evil-2
 */

import { spawn } from "node:child_process";
import { resolve } from "node:path";

const ALL_SCENARIOS = [
  "s11-soak",
  "s12-1000-tools",
  "s13-concurrent-servers",
  "s14-provider-churn",
  "s15-mixed-tier-burst",
  "s16-dos-variety",
  "s17-stringify-profile",
  "s18-max-pages",
  "s19-provider-chaos",
  "s20-bridge-e2e",
];

function parseArgs(argv: string[]): { only?: string[]; skip?: string[] } {
  const out: { only?: string[]; skip?: string[] } = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--only" && argv[i + 1]) out.only = argv[++i]!.split(",").map((s) => s.trim());
    else if (argv[i] === "--skip" && argv[i + 1]) out.skip = argv[++i]!.split(",").map((s) => s.trim());
  }
  return out;
}

async function runOne(name: string): Promise<{ name: string; ok: boolean; durationMs: number; tail: string }> {
  return new Promise((res) => {
    const scriptPath = resolve(new URL(".", import.meta.url).pathname, "scenarios", `${name}.ts`);
    const t0 = performance.now();
    const proc = spawn("node", ["--import", "tsx/esm", scriptPath], { stdio: ["ignore", "pipe", "pipe"] });
    let out = ""; let err = "";
    proc.stdout?.on("data", (c) => { const t = c.toString(); out += t; process.stdout.write(t); });
    proc.stderr?.on("data", (c) => { const t = c.toString(); err += t; process.stderr.write(t); });
    proc.on("exit", (code) => {
      const durationMs = performance.now() - t0;
      const tail = (out + err).slice(-400);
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
  console.log(`[run-all-2] running ${scenarios.length} scenario(s): ${scenarios.join(", ")}`);
  const results: Array<{ name: string; ok: boolean; durationMs: number; tail: string }> = [];
  for (const s of scenarios) {
    console.log(`\n${"═".repeat(72)}`);
    console.log(`▶ ${s}`);
    console.log("═".repeat(72));
    const r = await runOne(s);
    results.push(r);
  }
  console.log(`\n${"═".repeat(72)}`);
  console.log("BENCH-EVIL-2 SUMMARY");
  console.log("═".repeat(72));
  for (const r of results) {
    const status = r.ok ? "PASS" : "FAIL";
    console.log(`[${status}] ${r.name.padEnd(28)} ${(r.durationMs / 1000).toFixed(1)}s`);
  }
  const failed = results.filter((r) => !r.ok);
  if (failed.length > 0) {
    console.error(`\n${failed.length} scenario(s) failed.`);
    process.exit(1);
  }
}

main().catch((err) => { console.error("[run-all-2] FATAL:", err); process.exit(2); });
