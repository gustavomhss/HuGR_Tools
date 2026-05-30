#!/usr/bin/env tsx
/**
 * S12 — 1000-tool schema explosion
 *
 * Boots the kernel with MANY_TOOLS=1000 — each tool has a moderately
 * complex z.object schema (5 fields incl. z.enum + z.array). Measures:
 *   1. `createServer` boot time (precomputes all 1000 JSON schemas via
 *      W11-SCHEMA-CACHE)
 *   2. tools/list response time at scale (should be O(N) Map lookup,
 *      near-instant per request)
 *   3. RSS at boot vs steady-state
 *
 * Validates that W11-SCHEMA-CACHE generalises beyond the 84-tool cloudflare
 * bundle.
 */

import {
  startHost,
  makeToken,
  listPayload,
  postRpc,
  summarise,
  serverRssMb,
  runWithConcurrency,
  writeResult,
} from "../lib/host.js";
import { spawn } from "node:child_process";
import { resolve } from "node:path";

const TOOL_COUNT = 1000;
const LIST_REQUESTS = 200;
const CONCURRENCY = 25;

async function measureBootTime(): Promise<{ bootMs: number; rssAtBootMb: number; toolCount: number }> {
  // Time how long it takes the worker-host to print "kernel server listening"
  // when MANY_TOOLS=1000 is set. That ms covers schema precomputation.
  const scriptPath = resolve(new URL("..", import.meta.url).pathname, "worker-host.ts");
  return await new Promise((resolveBoot, rejectBoot) => {
    const env = {
      ...process.env,
      PORT: "8898",
      MANY_TOOLS: String(TOOL_COUNT),
      RL_MAX: "10000000",
    } as Record<string, string>;
    const t0 = performance.now();
    const proc = spawn("node", ["--import", "tsx/esm", scriptPath], { env, stdio: ["ignore", "pipe", "pipe"] });
    let toolCount = 0;
    let buf = "";
    const timeout = setTimeout(() => { proc.kill("SIGKILL"); rejectBoot(new Error("boot timeout")); }, 60_000);
    proc.stdout?.on("data", async (chunk: Buffer) => {
      buf += chunk.toString();
      const m = buf.match(/tools loaded:\s*(\d+)/);
      if (m && m[1]) toolCount = parseInt(m[1], 10);
      if (buf.includes("kernel server listening")) {
        clearTimeout(timeout);
        const bootMs = performance.now() - t0;
        // Sample RSS immediately after listen
        try {
          const r = await fetch("http://127.0.0.1:8898/__bench/rss");
          const j = await r.json() as { rssMb: number };
          proc.kill("SIGTERM");
          resolveBoot({ bootMs, rssAtBootMb: j.rssMb, toolCount });
        } catch (err) {
          proc.kill("SIGTERM");
          rejectBoot(err);
        }
      }
    });
    proc.stderr?.on("data", () => { /* ignore noisy stderr */ });
    proc.on("exit", (code) => {
      clearTimeout(timeout);
      if (code !== 0 && code !== null) {
        rejectBoot(new Error(`worker-host exited with code ${code}`));
      }
    });
  });
}

async function main(): Promise<void> {
  console.log(`[S12] measuring boot time with ${TOOL_COUNT} synthetic tools`);
  const boot = await measureBootTime();
  console.log(`[S12] boot=${boot.bootMs.toFixed(1)} ms; tools loaded=${boot.toolCount}; RSS at boot=${boot.rssAtBootMb.toFixed(1)} MB`);

  // Re-boot for steady-state E2E
  console.log(`[S12] booting host on :8812 for E2E tools/list timing`);
  const host = await startHost({ port: 8812, manyTools: TOOL_COUNT, rateLimitMax: 10_000_000 });
  try {
    const warmToken = makeToken("s12-warm");
    // Warm-up
    for (let i = 0; i < 10; i++) await postRpc(host.baseUrl, listPayload(i), warmToken);
    // Measure response bytes
    const probe = await fetch(`${host.baseUrl}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${warmToken}` },
      body: listPayload(0),
    });
    const probeText = await probe.text();
    const probeBytes = Buffer.byteLength(probeText);
    const probeJson = JSON.parse(probeText) as { result?: { tools?: unknown[] } };
    const listedTools = probeJson.result?.tools?.length ?? 0;

    console.log(`[S12] tools/list returns ${listedTools} tools in ${probeBytes} bytes`);

    const rssMid = (await serverRssMb(host.baseUrl)).rssMb;
    console.log(`[S12] firing ${LIST_REQUESTS} tools/list requests (c=${CONCURRENCY})`);
    const t0 = performance.now();
    const outcomes = await runWithConcurrency(LIST_REQUESTS, CONCURRENCY, async (i) =>
      postRpc(host.baseUrl, listPayload(i), makeToken(`s12-u-${i}`)),
    );
    const elapsedMs = performance.now() - t0;
    const ok = outcomes.filter((o) => o.status === "ok").length;
    const stats = summarise(outcomes.map((o) => o.latencyMs));
    const rssEnd = (await serverRssMb(host.baseUrl)).rssMb;

    const summary = {
      tool_count: TOOL_COUNT,
      tools_loaded: boot.toolCount,
      boot_time_ms: boot.bootMs,
      rss_at_boot_mb: boot.rssAtBootMb,
      rss_steady_state_mb: rssEnd,
      response_bytes: probeBytes,
      e2e_tools_list: {
        n: LIST_REQUESTS,
        concurrency: CONCURRENCY,
        elapsed_ms: elapsedMs,
        rps: LIST_REQUESTS / (elapsedMs / 1000),
        ok,
        errors: LIST_REQUESTS - ok,
        latency: stats,
      },
      rss_mid_mb: rssMid,
      headline: `1000 tools booted in ${boot.bootMs.toFixed(0)} ms; tools/list p99=${stats.p99.toFixed(1)} ms; response ${(probeBytes / 1024).toFixed(1)} KB`,
    };
    const path = writeResult("s12-1000-tools", summary);
    console.log(`[S12] result → ${path}`);
    console.log(`[S12] ${summary.headline}`);
  } finally {
    await host.stop();
  }
}

main().catch((err) => { console.error("[S12] FATAL:", err); process.exit(1); });
