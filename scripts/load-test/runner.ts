#!/usr/bin/env tsx
/**
 * scripts/load-test/runner.ts
 *
 * Node-native load test executor for the HuGR kernel + cloudflare bundle.
 * No external dependencies beyond Node built-ins — uses native fetch() with
 * concurrent Promise.all loops to sustain load.
 *
 * Steps:
 *   1. Boot worker-host.ts (kernel server) as a child process.
 *   2. Wait for it to be ready.
 *   3. Execute each scenario from fixtures/scenarios.json.
 *   4. Print per-scenario throughput, p50/p95/p99 latency, error rate, RSS.
 *   5. Teardown worker-host process.
 *
 * Usage:
 *   pnpm loadtest
 *   pnpm loadtest -- --scenario "tools/call burst 1000 users"
 *   pnpm loadtest -- --host http://127.0.0.1:8787  # point at running server
 */

import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Buffer } from "node:buffer";

// ─── Types ─────────────────────────────────────────────────────────────────

interface Scenario {
  name: string;
  description: string;
  method: "tools/list" | "tools/call" | "mixed";
  tool?: string;
  params?: Record<string, unknown>;
  connections: number;
  duration: number; // seconds
  token: "pro" | "free" | "single-user";
  expectStatus?: number;
  notes?: string;
}

interface ScenarioResult {
  name: string;
  durationMs: number;
  totalRequests: number;
  successfulRequests: number;
  errorRequests: number;
  rateLimitedRequests: number;
  rps: number;
  latencyMs: {
    p50: number;
    p95: number;
    p99: number;
    min: number;
    max: number;
    avg: number;
  };
  memoryRss: {
    startMb: number;
    midMb: number;
    endMb: number;
    growthMb: number;
  };
  errorRate: number; // 0–1
}

// ─── Auth token generation ─────────────────────────────────────────────────

function makeToken(userId: string, plan: "free" | "pro"): string {
  const payload = JSON.stringify({ sub: userId, plan, scopes: ["hugr:tools"], trial_expires_at: null });
  return Buffer.from(payload).toString("base64");
}

const TOKENS: Record<string, string> = {
  pro: makeToken("loadtest-pro-user", "pro"),
  free: makeToken("loadtest-free-user", "free"),
  "single-user": makeToken("single-user-fixed-id", "pro"),
};

// ─── JSON-RPC request builders ─────────────────────────────────────────────

function buildListPayload(id: number): string {
  return JSON.stringify({ jsonrpc: "2.0", id, method: "tools/list", params: {} });
}

function buildCallPayload(id: number, toolName: string, params: Record<string, unknown>): string {
  return JSON.stringify({
    jsonrpc: "2.0",
    id,
    method: "tools/call",
    params: { name: toolName, arguments: params },
  });
}

// ─── Percentile helper ─────────────────────────────────────────────────────

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.max(0, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx] ?? 0;
}

// ─── Worker-host process management ───────────────────────────────────────

function startWorkerHost(port: number): { proc: ChildProcess; ready: Promise<void> } {
  const scriptPath = resolve(new URL(".", import.meta.url).pathname, "worker-host.ts");

  const proc = spawn(
    "node",
    ["--import", "tsx/esm", scriptPath],
    {
      env: { ...process.env, PORT: String(port) },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );

  const ready = new Promise<void>((resolveReady, rejectReady) => {
    let output = "";
    const timeout = setTimeout(() => rejectReady(new Error("worker-host timed out (15s)")), 15_000);

    proc.stdout?.on("data", (chunk: Buffer) => {
      output += chunk.toString();
      if (output.includes("kernel server listening")) {
        clearTimeout(timeout);
        resolveReady();
      }
    });

    proc.stderr?.on("data", (chunk: Buffer) => {
      const text = chunk.toString();
      // TypeScript / module errors that prevent startup
      if (text.includes("Error") && !output.includes("kernel server listening")) {
        clearTimeout(timeout);
        rejectReady(new Error(`worker-host stderr: ${text.slice(0, 500)}`));
      }
    });

    proc.on("exit", (code) => {
      clearTimeout(timeout);
      if (code !== 0 && code !== null) {
        rejectReady(new Error(`worker-host exited with code ${code}`));
      }
    });
  });

  return { proc, ready };
}

// ─── Single request ────────────────────────────────────────────────────────

interface RequestOutcome {
  latencyMs: number;
  status: "ok" | "error" | "rate_limited" | "network_error";
  httpStatus: number;
}

async function doRequest(
  baseUrl: string,
  payload: string,
  token: string,
): Promise<RequestOutcome> {
  const start = performance.now();
  try {
    const res = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: payload,
    });

    const latencyMs = performance.now() - start;
    const body = await res.json() as { error?: { data?: { error?: string } }; result?: unknown };

    if (body.error) {
      const errCode = body.error?.data?.error ?? "";
      if (errCode === "rate_limited") {
        return { latencyMs, status: "rate_limited", httpStatus: res.status };
      }
      return { latencyMs, status: "error", httpStatus: res.status };
    }

    return { latencyMs, status: "ok", httpStatus: res.status };
  } catch {
    const latencyMs = performance.now() - start;
    return { latencyMs, status: "network_error", httpStatus: 0 };
  }
}

// ─── Scenario runner ───────────────────────────────────────────────────────

async function runScenario(
  scenario: Scenario,
  baseUrl: string,
): Promise<ScenarioResult> {
  const token = TOKENS[scenario.token] ?? TOKENS["pro"]!;
  const durationMs = scenario.duration * 1000;
  const concurrency = scenario.connections;

  // Build payload factory based on method
  function makePayload(id: number): string {
    if (scenario.method === "tools/list") {
      return buildListPayload(id);
    }
    if (scenario.method === "mixed") {
      return id % 2 === 0
        ? buildListPayload(id)
        : buildCallPayload(id, scenario.tool ?? "cf_zone_readiness_check", scenario.params ?? {});
    }
    // tools/call
    return buildCallPayload(id, scenario.tool ?? "cf_zone_readiness_check", scenario.params ?? {});
  }

  const latencies: number[] = [];
  let successCount = 0;
  let errorCount = 0;
  let rateLimitedCount = 0;
  let requestId = 0;

  const startMs = performance.now();
  const memStart = process.memoryUsage().rss / 1024 / 1024;
  let memMid = memStart;
  let memMidRecorded = false;

  // Launch `concurrency` workers that each fire requests in a loop until deadline
  const deadline = startMs + durationMs;

  const workers = Array.from({ length: concurrency }, async () => {
    while (performance.now() < deadline) {
      const id = ++requestId;
      const payload = makePayload(id);
      const outcome = await doRequest(baseUrl, payload, token);

      latencies.push(outcome.latencyMs);

      if (outcome.status === "ok") {
        successCount++;
      } else if (outcome.status === "rate_limited") {
        rateLimitedCount++;
      } else {
        errorCount++;
      }

      // Sample mid-run RSS
      if (!memMidRecorded && performance.now() - startMs > durationMs / 2) {
        memMidRecorded = true;
        memMid = process.memoryUsage().rss / 1024 / 1024;
      }
    }
  });

  await Promise.all(workers);

  const wallMs = performance.now() - startMs;
  const memEnd = process.memoryUsage().rss / 1024 / 1024;

  const sorted = latencies.slice().sort((a, b) => a - b);
  const avg = sorted.length > 0 ? sorted.reduce((s, v) => s + v, 0) / sorted.length : 0;

  const totalRequests = latencies.length;
  const rps = totalRequests / (wallMs / 1000);

  return {
    name: scenario.name,
    durationMs: wallMs,
    totalRequests,
    successfulRequests: successCount,
    errorRequests: errorCount,
    rateLimitedRequests: rateLimitedCount,
    rps,
    latencyMs: {
      p50: percentile(sorted, 50),
      p95: percentile(sorted, 95),
      p99: percentile(sorted, 99),
      min: sorted[0] ?? 0,
      max: sorted[sorted.length - 1] ?? 0,
      avg,
    },
    memoryRss: {
      startMb: memStart,
      midMb: memMid,
      endMb: memEnd,
      growthMb: memEnd - memStart,
    },
    errorRate: totalRequests > 0 ? (errorCount + rateLimitedCount) / totalRequests : 0,
  };
}

// ─── Output formatting ─────────────────────────────────────────────────────

function printResult(result: ScenarioResult): void {
  const sep = "─".repeat(68);
  const pass = result.errorRate < 0.01 ? "PASS" : result.errorRate < 0.05 ? "WARN" : "FAIL";
  console.log(`\n${sep}`);
  console.log(`  ${result.name}`);
  console.log(`  Status  : ${pass}`);
  console.log(`${sep}`);
  console.log(`  Throughput  : ${result.rps.toFixed(1)} rps  (${result.totalRequests} reqs / ${(result.durationMs / 1000).toFixed(1)} s)`);
  console.log(`  Latency p50 : ${result.latencyMs.p50.toFixed(1)} ms`);
  console.log(`  Latency p95 : ${result.latencyMs.p95.toFixed(1)} ms`);
  console.log(`  Latency p99 : ${result.latencyMs.p99.toFixed(1)} ms`);
  console.log(`  Latency avg : ${result.latencyMs.avg.toFixed(1)} ms`);
  console.log(`  Latency min : ${result.latencyMs.min.toFixed(1)} ms`);
  console.log(`  Latency max : ${result.latencyMs.max.toFixed(1)} ms`);
  console.log(`  Success     : ${result.successfulRequests}`);
  console.log(`  Errors      : ${result.errorRequests}`);
  console.log(`  Rate-limited: ${result.rateLimitedRequests}`);
  console.log(`  Error rate  : ${(result.errorRate * 100).toFixed(2)}%`);
  console.log(`  RSS start   : ${result.memoryRss.startMb.toFixed(1)} MB`);
  console.log(`  RSS mid     : ${result.memoryRss.midMb.toFixed(1)} MB`);
  console.log(`  RSS end     : ${result.memoryRss.endMb.toFixed(1)} MB`);
  console.log(`  RSS growth  : ${result.memoryRss.growthMb > 0 ? "+" : ""}${result.memoryRss.growthMb.toFixed(1)} MB`);
}

function printSummary(results: ScenarioResult[]): void {
  const sep = "═".repeat(68);
  console.log(`\n${sep}`);
  console.log("  LOAD TEST SUMMARY");
  console.log(sep);

  let anyFail = false;
  for (const r of results) {
    const pass = r.errorRate < 0.01 ? "PASS" : r.errorRate < 0.05 ? "WARN" : "FAIL";
    if (pass === "FAIL") anyFail = true;
    const rpsStr = `${r.rps.toFixed(0)} rps`.padEnd(12);
    const p99Str = `p99=${r.latencyMs.p99.toFixed(0)}ms`.padEnd(14);
    const errStr = `err=${(r.errorRate * 100).toFixed(1)}%`.padEnd(12);
    console.log(`  [${pass}] ${r.name.slice(0, 40).padEnd(40)} ${rpsStr} ${p99Str} ${errStr}`);
  }
  console.log(sep);
  console.log(`  Overall: ${anyFail ? "FAIL (some scenarios exceeded 5% error threshold)" : "PASS"}`);
  console.log(sep);
}

// ─── Wait for server to be ready ──────────────────────────────────────────

async function waitForServer(baseUrl: string, maxWaitMs = 10_000): Promise<void> {
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/mcp`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${TOKENS["pro"]}`,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 0, method: "tools/list", params: {} }),
      });
      if (res.ok || res.status === 400) return; // 400 = server is up, bad request
    } catch {
      // not ready yet
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Server at ${baseUrl} did not become ready within ${maxWaitMs}ms`);
}

// ─── CLI argument parsing ──────────────────────────────────────────────────

interface CliArgs {
  scenario?: string;
  host?: string;
  skipHost: boolean;
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = { skipHost: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--scenario" && argv[i + 1]) {
      args.scenario = argv[++i];
    } else if (argv[i]?.startsWith("--scenario=")) {
      args.scenario = argv[i]!.slice("--scenario=".length);
    } else if (argv[i] === "--host" && argv[i + 1]) {
      args.host = argv[++i];
      args.skipHost = true; // external host — don't spawn worker-host
    } else if (argv[i]?.startsWith("--host=")) {
      args.host = argv[i]!.slice("--host=".length);
      args.skipHost = true;
    }
  }
  return args;
}

// ─── Main ──────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));

  const scenariosPath = resolve(new URL(".", import.meta.url).pathname, "fixtures/scenarios.json");
  const allScenarios = JSON.parse(readFileSync(scenariosPath, "utf8")) as Scenario[];

  // Filter scenarios if --scenario flag given
  const scenarios = args.scenario
    ? allScenarios.filter((s) => s.name === args.scenario)
    : allScenarios;

  if (scenarios.length === 0) {
    console.error(`No scenarios matched. Available:\n${allScenarios.map((s) => `  - ${s.name}`).join("\n")}`);
    process.exit(1);
  }

  const port = 8787;
  const baseUrl = args.host ?? `http://127.0.0.1:${port}`;

  let workerProc: ChildProcess | null = null;

  // Boot worker-host unless pointed at an external server
  if (!args.skipHost) {
    console.log("[runner] Starting worker-host (kernel server with mocked provider)…");
    const { proc, ready } = startWorkerHost(port);
    workerProc = proc;

    try {
      await ready;
      console.log("[runner] worker-host is up");
    } catch (err) {
      console.error("[runner] worker-host failed to start:", err);
      proc.kill();
      process.exit(1);
    }
  } else {
    console.log(`[runner] Using external server at ${baseUrl}`);
  }

  // Confirm server accepts requests before hammering it
  try {
    await waitForServer(baseUrl);
    console.log("[runner] Server health check passed");
  } catch (err) {
    console.error("[runner] Server health check failed:", err);
    workerProc?.kill();
    process.exit(1);
  }

  console.log(`\n[runner] Running ${scenarios.length} scenario(s)…`);
  const results: ScenarioResult[] = [];

  for (const scenario of scenarios) {
    console.log(`\n[runner] → ${scenario.name} (connections=${scenario.connections}, duration=${scenario.duration}s)`);
    if (scenario.description) console.log(`         ${scenario.description}`);

    const result = await runScenario(scenario, baseUrl);
    results.push(result);
    printResult(result);
  }

  printSummary(results);

  // Teardown
  if (workerProc) {
    workerProc.kill("SIGTERM");
    console.log("\n[runner] worker-host stopped");
  }

  // Exit non-zero if any scenario failed hard (>5% errors excluding rate-limits from rate-limit stress test)
  const hardFails = results.filter((r) => {
    // The rate-limit scenario expects some rate-limited responses — don't fail the run for them
    if (r.name.includes("rate-limit")) return false;
    return r.errorRate > 0.05;
  });
  if (hardFails.length > 0) {
    console.error(`[runner] ${hardFails.length} scenario(s) exceeded error threshold`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("[runner] fatal:", err);
  process.exit(2);
});
