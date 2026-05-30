/**
 * scripts/load-test/lib/host.ts
 *
 * Shared helpers for adversarial scenarios (S1–S10). Boots a worker-host
 * subprocess with per-scenario env overrides (rate-limit, slow sink, error
 * rate, pathological schema), waits for the "kernel server listening" line
 * on stdout, exposes a clean shutdown helper, and serialises results to
 * `scripts/load-test/results/<scenario>-<timestamp>.json`.
 *
 * Why a fresh subprocess per scenario: the kernel keeps an in-memory
 * rate-limit Map and the bearer cache lives in the identity provider; we
 * want each scenario to start from a clean slate so we are measuring the
 * cold-path cost honestly.
 */

import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { Buffer } from "node:buffer";

const RESULTS_DIR = resolve(new URL("..", import.meta.url).pathname, "results");
mkdirSync(RESULTS_DIR, { recursive: true });

export interface HostHandle {
  proc: ChildProcess;
  port: number;
  baseUrl: string;
  stop(): Promise<void>;
}

export interface HostOptions {
  port?: number;
  rateLimitMax?: number;
  rateLimitWindowMs?: number;
  sinkDelayMs?: number;
  errorRatePct?: number;
  pathologicalSchema?: boolean;
  // BENCH-EVIL-2 knobs
  manyTools?: number;
  providerChaos?: boolean;
  providerLatencyMs?: number;
  maxPagesTool?: boolean;
  hugrMaxPages?: number;
  variableBodyTool?: boolean;
  apiCallTimeoutMs?: number;
  exposeGc?: boolean;
}

export async function startHost(opts: HostOptions = {}): Promise<HostHandle> {
  const port = opts.port ?? 8787;
  const scriptPath = resolve(new URL("..", import.meta.url).pathname, "worker-host.ts");

  const env: Record<string, string> = {
    ...process.env as Record<string, string>,
    PORT: String(port),
    RL_MAX: String(opts.rateLimitMax ?? 100_000),
    RL_WINDOW_MS: String(opts.rateLimitWindowMs ?? 60_000),
    SINK_DELAY_MS: String(opts.sinkDelayMs ?? 0),
    ERROR_RATE_PCT: String(opts.errorRatePct ?? 0),
    PATHOLOGICAL_SCHEMA: opts.pathologicalSchema ? "1" : "0",
    MANY_TOOLS: String(opts.manyTools ?? 0),
    PROVIDER_CHAOS: opts.providerChaos ? "1" : "0",
    PROVIDER_LATENCY_MS: String(opts.providerLatencyMs ?? 0),
    MAX_PAGES_TOOL: opts.maxPagesTool ? "1" : "0",
    HUGR_MAX_PAGES: String(opts.hugrMaxPages ?? 20),
    VARIABLE_BODY_TOOL: opts.variableBodyTool ? "1" : "0",
    API_CALL_TIMEOUT_MS: String(opts.apiCallTimeoutMs ?? 30_000),
  };

  const nodeArgs = opts.exposeGc
    ? ["--expose-gc", "--import", "tsx/esm", scriptPath]
    : ["--import", "tsx/esm", scriptPath];
  const proc = spawn("node", nodeArgs, {
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });

  await new Promise<void>((resolveReady, rejectReady) => {
    let output = "";
    const timeout = setTimeout(() => rejectReady(new Error("worker-host timed out (20s)")), 20_000);
    proc.stdout?.on("data", (chunk: Buffer) => {
      output += chunk.toString();
      if (output.includes("kernel server listening")) {
        clearTimeout(timeout);
        resolveReady();
      }
    });
    proc.stderr?.on("data", (chunk: Buffer) => {
      const text = chunk.toString();
      // Surface only fatal errors before listen; ignore noisy zod warnings etc.
      if (text.includes("Error") && !output.includes("kernel server listening")) {
        clearTimeout(timeout);
        rejectReady(new Error(`worker-host stderr: ${text.slice(0, 800)}`));
      }
    });
    proc.on("exit", (code) => {
      clearTimeout(timeout);
      if (code !== 0 && code !== null && !output.includes("kernel server listening")) {
        rejectReady(new Error(`worker-host exited with code ${code}`));
      }
    });
  });

  return {
    proc,
    port,
    baseUrl: `http://127.0.0.1:${port}`,
    async stop() {
      proc.kill("SIGTERM");
      await new Promise<void>((r) => {
        proc.on("exit", () => r());
        setTimeout(() => { proc.kill("SIGKILL"); r(); }, 2_000);
      });
    },
  };
}

// ─── Auth token helper (matches worker-host.ts inline-JWT format) ──────────

export function makeToken(userId: string, plan: "free" | "pro" = "pro"): string {
  const payload = JSON.stringify({
    sub: userId,
    plan,
    scopes: ["hugr:tools"],
    trial_expires_at: null,
  });
  return Buffer.from(payload).toString("base64");
}

// ─── JSON-RPC payload builders ─────────────────────────────────────────────

export function listPayload(id: number): string {
  return JSON.stringify({ jsonrpc: "2.0", id, method: "tools/list", params: {} });
}

export function callPayload(
  id: number,
  toolName: string,
  params: Record<string, unknown>,
): string {
  return JSON.stringify({
    jsonrpc: "2.0",
    id,
    method: "tools/call",
    params: { name: toolName, arguments: params },
  });
}

// ─── Request helper with latency measurement ───────────────────────────────

export interface CallOutcome {
  latencyMs: number;
  status: "ok" | "error" | "rate_limited";
  httpStatus: number;
  errorCode?: string;
}

export async function postRpc(
  baseUrl: string,
  payload: string,
  token: string,
): Promise<CallOutcome> {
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
    const body = await res.json() as {
      error?: { data?: { error?: string } };
      result?: { isError?: boolean };
    };
    if (body.error) {
      const code = body.error?.data?.error ?? "error";
      if (code === "rate_limited") {
        return { latencyMs, status: "rate_limited", httpStatus: res.status, errorCode: code };
      }
      return { latencyMs, status: "error", httpStatus: res.status, errorCode: code };
    }
    // tools/call success may still have isError=true (handler degraded) — treat as error
    if (body.result?.isError === true) {
      return { latencyMs, status: "error", httpStatus: res.status, errorCode: "handler_error" };
    }
    return { latencyMs, status: "ok", httpStatus: res.status };
  } catch (err) {
    const latencyMs = performance.now() - start;
    return { latencyMs, status: "error", httpStatus: 0, errorCode: String(err).slice(0, 100) };
  }
}

// ─── Percentile + RSS helpers ─────────────────────────────────────────────

export function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.max(0, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx] ?? 0;
}

export function summarise(latencies: number[]): {
  p50: number; p95: number; p99: number; min: number; max: number; avg: number;
} {
  if (latencies.length === 0) return { p50: 0, p95: 0, p99: 0, min: 0, max: 0, avg: 0 };
  const sorted = latencies.slice().sort((a, b) => a - b);
  const avg = sorted.reduce((s, v) => s + v, 0) / sorted.length;
  return {
    p50: percentile(sorted, 50),
    p95: percentile(sorted, 95),
    p99: percentile(sorted, 99),
    min: sorted[0] ?? 0,
    max: sorted[sorted.length - 1] ?? 0,
    avg,
  };
}

export function rssMb(): number {
  return process.memoryUsage().rss / 1024 / 1024;
}

/** Fetch RSS of the worker-host kernel process via the /__bench/rss endpoint. */
export async function serverRssMb(baseUrl: string): Promise<{ rssMb: number; heapUsedMb: number; heapTotalMb: number; externalMb: number; tsMs: number }> {
  const res = await fetch(`${baseUrl}/__bench/rss`);
  return (await res.json()) as { rssMb: number; heapUsedMb: number; heapTotalMb: number; externalMb: number; tsMs: number };
}

// ─── Run N tasks with bounded concurrency ─────────────────────────────────

export async function runWithConcurrency<T>(
  total: number,
  concurrency: number,
  fn: (i: number) => Promise<T>,
): Promise<T[]> {
  const results: T[] = new Array(total);
  let next = 0;
  const workers = Array.from({ length: Math.min(concurrency, total) }, async () => {
    while (true) {
      const i = next++;
      if (i >= total) return;
      results[i] = await fn(i);
    }
  });
  await Promise.all(workers);
  return results;
}

// ─── Result persistence ────────────────────────────────────────────────────

export function writeResult(scenarioId: string, payload: Record<string, unknown>): string {
  const ts = new Date().toISOString().replace(/[:.]/g, "-");
  const filename = `${scenarioId}-${ts}.json`;
  const path = resolve(RESULTS_DIR, filename);
  writeFileSync(path, JSON.stringify({
    scenario: scenarioId,
    timestampIso: new Date().toISOString(),
    node: process.version,
    platform: `${process.platform}-${process.arch}`,
    ...payload,
  }, null, 2));
  return path;
}

export { RESULTS_DIR };
