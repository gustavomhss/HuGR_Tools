#!/usr/bin/env tsx
/**
 * S9 — Manifest in-flight race verification
 *
 * The W8-KERNEL-RESILIENCE in-flight dedup pattern in
 * scripts/bridge-reference/proxy.ts uses:
 *   manifestInFlight: Map<string, Promise<Manifest>>
 *
 * Fire 100 concurrent callBridgedTool with the same manifestUrl (cold
 * start). Verify:
 *  - exactly 1 manifest HTTP fetch happens (we count via a wrapped
 *    fetchImpl)
 *  - the 100th call's latency is essentially the same as the 1st (no
 *    serialisation)
 *
 * We use an http://-style manifestUrl so fetchImpl is invoked (file://
 * goes through node:fs and bypasses fetch).
 */

import { startHost, makeToken, writeResult, summarise } from "../lib/host.js";
import { callBridgedTool, _clearManifestCache } from "../../bridge-reference/proxy.js";
import http from "node:http";
import { AddressInfo } from "node:net";

const N = 100;

interface ManifestServer { server: http.Server; url: string; fetchCount: { n: number }; }

async function startManifestServer(host: { baseUrl: string }): Promise<ManifestServer> {
  // Synthetic manifest server. Sleeps 250 ms before serving the manifest to
  // give concurrent callers time to pile up in manifestInFlight.
  const fetchCount = { n: 0 };
  const manifestBody = JSON.stringify({
    endpoint: { url: `${host.baseUrl}/mcp` },
    tools: [{ name: "cf_zone_readiness_check", required_scope: [] }],
  });
  const server = http.createServer((req, res) => {
    fetchCount.n++;
    setTimeout(() => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(manifestBody);
    }, 250);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const addr = server.address() as AddressInfo;
  return { server, url: `http://127.0.0.1:${addr.port}/manifest.json`, fetchCount };
}

async function main() {
  console.log("[S9] booting kernel + manifest-server with 250ms artificial fetch delay");
  const host = await startHost({ port: 8809, rateLimitMax: 10_000_000 });
  const m = await startManifestServer(host);
  const bearer = makeToken("s9-user");

  try {
    _clearManifestCache();
    console.log(`[S9] firing ${N} concurrent callBridgedTool against same URL (cold)`);

    const latencies: number[] = [];
    const startTimes: number[] = [];
    const endTimes: number[] = [];
    let errors = 0;

    const tStart = performance.now();
    const promises = Array.from({ length: N }, async (_, i) => {
      const t0 = performance.now();
      startTimes[i] = t0;
      try {
        await callBridgedTool({
          manifestUrl: m.url,
          toolName: "cf_zone_readiness_check",
          args: { domain_name: "loadtest.example.com" },
          bearer,
        });
      } catch (err) {
        errors++;
        console.error(`[S9] err on call ${i}:`, String(err).slice(0, 100));
      } finally {
        endTimes[i] = performance.now();
        latencies[i] = endTimes[i]! - t0;
      }
    });
    await Promise.all(promises);
    const totalElapsed = performance.now() - tStart;

    // Latency of 1st vs last successful caller (by completion order):
    const sortedByEnd = [...endTimes].sort((a, b) => a - b);
    const firstEnd = sortedByEnd[0]!;
    const lastEnd = sortedByEnd[sortedByEnd.length - 1]!;
    const stats = summarise(latencies);

    const dedupWorked = m.fetchCount.n === 1;
    const latencySpreadMs = lastEnd - firstEnd;

    const summary = {
      n_concurrent: N,
      manifest_url: m.url,
      manifest_fetch_count: m.fetchCount.n,
      expected_fetch_count: 1,
      dedup_worked: dedupWorked,
      total_elapsed_ms: totalElapsed,
      latency: stats,
      first_completion_at_ms: firstEnd - tStart,
      last_completion_at_ms: lastEnd - tStart,
      completion_spread_ms: latencySpreadMs,
      errors,
      headline: dedupWorked
        ? `In-flight dedup VERIFIED: ${N} concurrent cold calls triggered exactly 1 manifest fetch; completion spread ${latencySpreadMs.toFixed(1)} ms.`
        : `DEDUP FAILED: ${N} concurrent calls triggered ${m.fetchCount.n} fetches (expected 1).`,
    };
    console.log(`[S9] fetches=${m.fetchCount.n} (expected 1), dedup=${dedupWorked ? "OK" : "FAIL"}`);
    console.log(`[S9] p50=${stats.p50.toFixed(1)} ms, p99=${stats.p99.toFixed(1)} ms, spread=${latencySpreadMs.toFixed(1)} ms`);

    const path = writeResult("s9-manifest-race", summary);
    console.log(`[S9] result → ${path}`);
  } finally {
    m.server.close();
    await host.stop();
  }
}

main().catch((err) => { console.error("[S9] FATAL:", err); process.exit(1); });
