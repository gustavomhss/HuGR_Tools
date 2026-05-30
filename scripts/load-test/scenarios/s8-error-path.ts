#!/usr/bin/env tsx
/**
 * S8 — Error path under load
 *
 * Boot the kernel with ERROR_RATE_PCT=50.  Half of the tool invocations
 * throw a ToolExecutionError that the kernel converts to an error
 * ToolResult (callStatus="error", isError=true).  Compare:
 *
 *  - p99 latency for OK responses vs ERROR responses
 *  - RSS delta (any leak in formatter / handleError?)
 *  - successful audit-sink fires per error (qualitative)
 *
 * Goal: verify the error path is not a performance cliff.
 *
 * NB: errors thrown by the HANDLER are wrapped via errorToToolResult →
 *     callStatus="error", but the HTTP response is still 200 with
 *     isError=true (graceful degradation per W7).  So we look at
 *     result.isError to distinguish.
 */

import { startHost, makeToken, callPayload, postRpc, summarise, runWithConcurrency, writeResult, serverRssMb } from "../lib/host.js";

const N = 1000;
const CONCURRENCY = 100;
const TOOL = "cf_zone_readiness_check";
const PARAMS = { domain_name: "loadtest.example.com" };

async function main() {
  console.log("[S8] booting kernel with 50% handler throw rate");
  const host = await startHost({
    port: 8808,
    rateLimitMax: 10_000_000,
    errorRatePct: 50,
  });
  try {
    const token = makeToken("s8-mixed-user");
    // Warmup
    for (let i = 0; i < 20; i++) {
      await postRpc(host.baseUrl, callPayload(i, TOOL, PARAMS), token);
    }
    if (global.gc) global.gc();
    const rssStartServer = (await serverRssMb(host.baseUrl)).rssMb;

    console.log(`[S8] firing ${N} tools/call (50% will throw)`);
    const t0 = performance.now();
    const outcomes = await runWithConcurrency(N, CONCURRENCY, async (i) => {
      return postRpc(host.baseUrl, callPayload(i, TOOL, PARAMS), token);
    });
    const elapsedMs = performance.now() - t0;
    if (global.gc) global.gc();
    const rssEndServer = (await serverRssMb(host.baseUrl)).rssMb;

    const ok = outcomes.filter((o) => o.status === "ok");
    const err = outcomes.filter((o) => o.status === "error");
    const rl = outcomes.filter((o) => o.status === "rate_limited");

    const okStats = summarise(ok.map((o) => o.latencyMs));
    const errStats = summarise(err.map((o) => o.latencyMs));

    const errorRate = err.length / N;
    const cliff = errStats.p99 > okStats.p99 * 1.5; // 50% extra would be a cliff

    const summary = {
      n: N,
      configured_error_rate_pct: 50,
      observed_error_count: err.length,
      observed_ok_count: ok.length,
      rate_limited: rl.length,
      observed_error_rate_pct: errorRate * 100,
      elapsed_ms: elapsedMs,
      rps: N / (elapsedMs / 1000),
      ok_latency: okStats,
      error_latency: errStats,
      server_rss_start_mb: rssStartServer,
      server_rss_end_mb: rssEndServer,
      server_rss_growth_mb: rssEndServer - rssStartServer,
      error_path_is_cliff: cliff,
      headline: cliff
        ? `Error path is a perf cliff: error p99=${errStats.p99.toFixed(1)} ms vs ok p99=${okStats.p99.toFixed(1)} ms.`
        : `Error path on par with success: error p99=${errStats.p99.toFixed(1)} ms vs ok p99=${okStats.p99.toFixed(1)} ms.`,
    };
    console.log(`[S8] ok=${ok.length}, err=${err.length}, rl=${rl.length}`);
    console.log(`[S8] ok p99=${okStats.p99.toFixed(1)} ms, err p99=${errStats.p99.toFixed(1)} ms, server RSS +${(rssEndServer - rssStartServer).toFixed(1)} MB`);
    const path = writeResult("s8-error-path", summary);
    console.log(`[S8] result → ${path}`);
  } finally {
    await host.stop();
  }
}

main().catch((err) => { console.error("[S8] FATAL:", err); process.exit(1); });
