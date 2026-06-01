#!/usr/bin/env tsx
/**
 * scripts/chaos-bench/runner.ts
 *
 * Orchestrates all 8 BENCH-CHAOS scenarios sequentially and produces a single
 * threshold-based PASS / WARN / FAIL verdict for the suite.
 *
 * Each scenario script self-reports its verdict on stdout as a
 * `... result=PASS|WARN|FAIL` headline (and in its JSON artifact). The runner
 * parses that headline; if a scenario crashes (non-zero exit) before printing
 * a verdict, that is treated as FAIL. The overall suite verdict is the worst
 * scenario verdict. Exit codes: PASS/WARN -> 0, FAIL -> 1 (WARN -> 1 with
 * --fail-on-warn or failOnWarn in slo-gate.json).
 *
 * Usage:
 *   pnpm bench:chaos
 *   pnpm tsx scripts/chaos-bench/runner.ts
 *   pnpm tsx scripts/chaos-bench/runner.ts --only ch01,ch03
 *   pnpm tsx scripts/chaos-bench/runner.ts --skip ch06
 *   pnpm tsx scripts/chaos-bench/runner.ts --fail-on-warn
 *   pnpm tsx scripts/chaos-bench/runner.ts --target https://hugr.example.workers.dev
 *
 * Note on --target: the 8 chaos scenarios inject faults by booting an
 * in-process worker-host with chaos env toggles (PROVIDER_CHAOS, time-skew,
 * etc.) that a remote Worker cannot be made to honour. Running chaos against a
 * live URL therefore requires deploying chaos-instrumented builds — tracked as
 * a blocker. The flag is accepted and forwarded as HUGR_CHAOS_TARGET so the
 * scenarios can opt in once such builds exist; today it is a no-op passthrough.
 */

import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { loadSloGate, worst, overallVerdict, type Verdict } from "../load-test/lib/slo-gate.js";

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

interface CliArgs {
  only?: string[];
  skip?: string[];
  failOnWarn: boolean;
  target?: string;
}

function parseArgs(argv: string[]): CliArgs {
  const out: CliArgs = { failOnWarn: false };
  for (let i = 0; i < argv.length; i++) {
    const cur = argv[i];
    if (cur === "--only" && argv[i + 1]) {
      out.only = argv[++i]!.split(",").map((s) => s.trim());
    } else if (cur === "--skip" && argv[i + 1]) {
      out.skip = argv[++i]!.split(",").map((s) => s.trim());
    } else if (cur === "--fail-on-warn") {
      out.failOnWarn = true;
    } else if ((cur === "--target" || cur === "--host") && argv[i + 1]) {
      out.target = argv[++i];
    } else if (cur?.startsWith("--target=")) {
      out.target = cur.slice("--target=".length);
    }
  }
  return out;
}

interface ScenarioRun {
  name: string;
  verdict: Verdict;
  durationMs: number;
  /** How the verdict was derived — for transparency in the summary. */
  source: "headline" | "crash" | "missing";
}

/**
 * Extracts the verdict a scenario printed in its `result=PASS|WARN|FAIL`
 * headline. Scenarios print the headline on the last few lines of stdout, so
 * we scan from the end and take the last match (the authoritative summary).
 */
function parseVerdict(output: string): Verdict | null {
  const matches = [...output.matchAll(/result=(PASS|WARN|FAIL)\b/g)];
  const last = matches[matches.length - 1];
  return last ? (last[1] as Verdict) : null;
}

async function runOne(name: string, target: string | undefined): Promise<ScenarioRun> {
  return new Promise((res) => {
    const scriptPath = resolve(new URL(".", import.meta.url).pathname, "scenarios", `${name}.ts`);
    const t0 = performance.now();
    const proc = spawn("node", ["--import", "tsx/esm", scriptPath], {
      stdio: ["ignore", "pipe", "pipe"],
      // HUGR_CHAOS_TARGET is forwarded for forward-compat; scenarios ignore it today.
      env: target ? { ...process.env, HUGR_CHAOS_TARGET: target } : process.env,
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
      const printed = parseVerdict(out + err);
      let verdict: Verdict;
      let source: ScenarioRun["source"];
      if (code !== 0) {
        // A non-zero exit means the scenario crashed/failed its own assertions.
        verdict = "FAIL";
        source = "crash";
      } else if (printed) {
        verdict = printed;
        source = "headline";
      } else {
        // Exited 0 but never printed a verdict — treat as FAIL, not a silent pass.
        verdict = "FAIL";
        source = "missing";
      }
      res({ name, verdict, durationMs, source });
    });
  });
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));

  // The chaos suite shares the load harness's SLO gate solely for the
  // failOnWarn policy — the per-metric thresholds live inside each scenario.
  const gate = loadSloGate();
  const failOnWarn = args.failOnWarn || gate.failOnWarn;

  let scenarios = ALL_SCENARIOS.slice();
  if (args.only) {
    scenarios = scenarios.filter((s) => args.only!.some((o) => s.startsWith(o)));
  }
  if (args.skip) {
    scenarios = scenarios.filter((s) => !args.skip!.some((o) => s.startsWith(o)));
  }

  if (scenarios.length === 0) {
    console.error("[chaos-runner] no scenarios matched --only/--skip filters");
    process.exit(1);
  }

  console.log(`[chaos-runner] Running ${scenarios.length}/8 scenarios: ${scenarios.join(", ")}`);
  console.log(`[chaos-runner] Started at ${new Date().toISOString()}`);
  if (args.target) {
    console.log(`[chaos-runner] --target ${args.target} forwarded as HUGR_CHAOS_TARGET (no-op until chaos-instrumented builds exist — see header).`);
  }

  const runs: ScenarioRun[] = [];

  for (const s of scenarios) {
    console.log(`\n${"═".repeat(72)}`);
    console.log(`▶ ${s}`);
    console.log("═".repeat(72));
    const r = await runOne(s, args.target);
    runs.push(r);
    console.log(`\n[chaos-runner] [${r.verdict}] ${s} completed in ${(r.durationMs / 1000).toFixed(1)}s (verdict source: ${r.source})`);
  }

  console.log(`\n${"═".repeat(72)}`);
  console.log("BENCH-CHAOS SUMMARY");
  console.log("═".repeat(72));

  const counts: Record<Verdict, number> = { PASS: 0, WARN: 0, FAIL: 0 };
  for (const r of runs) {
    counts[r.verdict]++;
    const note = r.source === "crash" ? " (crashed)" : r.source === "missing" ? " (no verdict printed)" : "";
    console.log(`[${r.verdict.padEnd(4)}] ${r.name.padEnd(40)} ${(r.durationMs / 1000).toFixed(1)}s${note}`);
  }

  // Build a synthetic ScenarioVerdict list so the overall/exit logic is shared
  // with the load runner — each chaos scenario contributes its headline verdict.
  let overall: Verdict = "PASS";
  for (const r of runs) overall = worst(overall, r.verdict);
  const { exitCode } = overallVerdict(
    runs.map((r) => ({ scenario: r.name, verdict: r.verdict, metrics: [] })),
    failOnWarn,
  );

  console.log("═".repeat(72));
  console.log(`  Total: ${runs.length} | PASS: ${counts.PASS} | WARN: ${counts.WARN} | FAIL: ${counts.FAIL}`);
  console.log(`  Overall: ${overall} (failOnWarn=${failOnWarn}) → exit ${exitCode}`);
  console.log("═".repeat(72));

  if (exitCode !== 0) {
    console.error(`\n[chaos-runner] suite verdict ${overall} → exit ${exitCode}`);
    process.exit(exitCode);
  }
}

main().catch((err) => {
  console.error("[chaos-runner] FATAL:", err);
  process.exit(2);
});
