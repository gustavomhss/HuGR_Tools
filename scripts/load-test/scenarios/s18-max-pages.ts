#!/usr/bin/env tsx
/**
 * S18 — HUGR_MAX_PAGES=200 reality
 *
 * Boot kernel with HUGR_MAX_PAGES=200 + a max_pages_aggregator tool that
 * loops 200 pages × 50 items each = 10 000 items per single call. Measure:
 *   - Peak heap during handler
 *   - Response body size
 *   - Total handler latency
 *
 * Validates the  ceiling under enterprise-scale aggregation.
 */

import { startHost, makeToken, callPayload, postRpc, summarise, serverRssMb, writeResult, runWithConcurrency } from "../lib/host.js";

const MAX_PAGES = 200;
const N_REQUESTS = 30;
const CONCURRENCY = 5;

async function main(): Promise<void> {
  console.log(`[S18] booting host with HUGR_MAX_PAGES=${MAX_PAGES} + max_pages_aggregator tool`);
  const host = await startHost({
    port: 8818,
    rateLimitMax: 10_000_000,
    maxPagesTool: true,
    hugrMaxPages: MAX_PAGES,
    exposeGc: true,
  });
  try {
    const token = makeToken("s18-user");
    const before = await serverRssMb(host.baseUrl);
    console.log(`[S18] pre-call: rss=${before.rssMb.toFixed(1)} MB heap=${before.heapUsedMb.toFixed(1)} MB`);

    // Single-call probe — measure response body size
    const probeRes = await fetch(`${host.baseUrl}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: callPayload(0, "max_pages_aggregator", { account_id: "acct-001" }),
    });
    const probeText = await probeRes.text();
    const probeBytes = Buffer.byteLength(probeText);
    const probeJson = JSON.parse(probeText) as { result?: { content?: Array<{ text?: string }>; isError?: boolean } };
    const itemLines = probeJson.result?.content?.[0]?.text?.split("\n").length ?? 0;
    console.log(`[S18] single-call response: ${probeBytes} bytes (~${(probeBytes / 1024).toFixed(1)} KB), ${itemLines} content lines`);

    // Sample peak heap by hammering concurrently
    let peakHeapMb = before.heapUsedMb;
    const sampler = setInterval(async () => {
      try {
        const s = await serverRssMb(host.baseUrl);
        if (s.heapUsedMb > peakHeapMb) peakHeapMb = s.heapUsedMb;
      } catch { /* ignore */ }
    }, 50);

    console.log(`[S18] firing ${N_REQUESTS} aggregator calls, c=${CONCURRENCY}`);
    const t0 = performance.now();
    const outcomes = await runWithConcurrency(N_REQUESTS, CONCURRENCY, async (i) =>
      postRpc(host.baseUrl, callPayload(i, "max_pages_aggregator", { account_id: "acct-001" }), token),
    );
    const elapsedMs = performance.now() - t0;
    clearInterval(sampler);

    const ok = outcomes.filter((o) => o.status === "ok").length;
    const stats = summarise(outcomes.map((o) => o.latencyMs));
    const after = await serverRssMb(host.baseUrl);
    // GC + resample
    await fetch(`${host.baseUrl}/__bench/gc`, { method: "POST" });
    await new Promise((r) => setTimeout(r, 300));
    const afterGc = await serverRssMb(host.baseUrl);

    const summary = {
      max_pages: MAX_PAGES,
      items_per_page: 50,
      total_items_per_call: MAX_PAGES * 50,
      n_requests: N_REQUESTS,
      concurrency: CONCURRENCY,
      elapsed_ms: elapsedMs,
      ok,
      errors: N_REQUESTS - ok,
      latency: stats,
      response_bytes_per_call: probeBytes,
      content_lines_per_call: itemLines,
      memory: {
        rss_before_mb: before.rssMb,
        heap_before_mb: before.heapUsedMb,
        peak_heap_during_mb: peakHeapMb,
        rss_after_mb: after.rssMb,
        heap_after_mb: after.heapUsedMb,
        rss_after_gc_mb: afterGc.rssMb,
        heap_after_gc_mb: afterGc.heapUsedMb,
        heap_growth_during_handler_mb: peakHeapMb - before.heapUsedMb,
      },
      headline: `200 pages × 50 items = 10 000 items per call; response ${(probeBytes / 1024).toFixed(1)} KB; p99=${stats.p99.toFixed(1)} ms; peak heap +${(peakHeapMb - before.heapUsedMb).toFixed(1)} MB`,
    };
    const path = writeResult("s18-max-pages", summary);
    console.log(`[S18] result → ${path}`);
    console.log(`[S18] ${summary.headline}`);
  } finally {
    await host.stop();
  }
}

main().catch((err) => { console.error("[S18] FATAL:", err); process.exit(1); });
