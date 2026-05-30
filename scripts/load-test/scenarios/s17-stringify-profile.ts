#!/usr/bin/env tsx
/**
 * S17 — JSON.stringify response-body bottleneck profile
 *
 * Uses the variable_body_tool (registered via VARIABLE_BODY_TOOL=1) to
 * return responses of 1 KB, 10 KB, 100 KB, 1 MB, 4 MB. Measure per-size:
 *   - p50/p99 request latency
 *   - throughput (rps) at each size
 *
 * Identifies the cliff where JSON.stringify becomes the dominant cost.
 */

import { startHost, makeToken, callPayload, postRpc, summarise, writeResult, runWithConcurrency } from "../lib/host.js";

const SIZES_KB = [1, 10, 100, 1024, 4096];
const REQUESTS_PER_SIZE = 200;
const CONCURRENCY = 20;

async function main(): Promise<void> {
  console.log("[S17] booting host with VARIABLE_BODY_TOOL=1");
  const host = await startHost({ port: 8817, rateLimitMax: 10_000_000, variableBodyTool: true });
  try {
    const token = makeToken("s17-user");
    // Warmup
    for (let i = 0; i < 10; i++) {
      await postRpc(host.baseUrl, callPayload(i, "variable_body_tool", { size_kb: 1 }), token);
    }

    const results: Array<{ size_kb: number; latency: ReturnType<typeof summarise>; rps: number; ok: number; errors: number; response_bytes_avg: number }> = [];
    for (const size_kb of SIZES_KB) {
      console.log(`[S17] firing ${REQUESTS_PER_SIZE} reqs at size_kb=${size_kb}`);
      // Pre-measure response size by one probe
      const probeRes = await fetch(`${host.baseUrl}/mcp`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: callPayload(0, "variable_body_tool", { size_kb }),
      });
      const probeText = await probeRes.text();
      const probeBytes = Buffer.byteLength(probeText);

      const t0 = performance.now();
      const outcomes = await runWithConcurrency(REQUESTS_PER_SIZE, CONCURRENCY, async (i) =>
        postRpc(host.baseUrl, callPayload(i, "variable_body_tool", { size_kb }), token),
      );
      const elapsedMs = performance.now() - t0;
      const ok = outcomes.filter((o) => o.status === "ok").length;
      const stats = summarise(outcomes.map((o) => o.latencyMs));
      const rps = REQUESTS_PER_SIZE / (elapsedMs / 1000);
      console.log(`[S17] size=${size_kb}KB → ${probeBytes} resp bytes; p50=${stats.p50.toFixed(1)} ms p99=${stats.p99.toFixed(1)} ms rps=${rps.toFixed(1)}`);
      results.push({ size_kb, latency: stats, rps, ok, errors: REQUESTS_PER_SIZE - ok, response_bytes_avg: probeBytes });
    }

    // Find the "cliff" — first size where p50 latency exceeds 2× the smallest
    const base = results[0]!.latency.p50;
    const cliff = results.find((r) => r.latency.p50 > base * 5);

    const summary = {
      sizes_kb: SIZES_KB,
      requests_per_size: REQUESTS_PER_SIZE,
      concurrency: CONCURRENCY,
      per_size: results,
      cliff_kb: cliff?.size_kb ?? null,
      headline: `JSON.stringify cliff: latency 5× baseline first appears at ${cliff?.size_kb ?? "(no cliff)"} KB; 1MB body p99=${results[3]?.latency.p99.toFixed(1) ?? "n/a"} ms`,
    };
    const path = writeResult("s17-stringify-profile", summary);
    console.log(`[S17] result → ${path}`);
    console.log(`[S17] ${summary.headline}`);
  } finally {
    await host.stop();
  }
}

main().catch((err) => { console.error("[S17] FATAL:", err); process.exit(1); });
