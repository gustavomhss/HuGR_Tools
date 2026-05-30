#!/usr/bin/env tsx
/**
 * S1 — Rate-limit Map bloat
 * Generate 100_000 unique user IDs; each fires 1 tools/call (under the cap).
 * Then fire a single tools/call from user_100001 — the kernel walks up to
 * 50 entries to evict expired ones; we measure that incremental cost.
 *
 * Goal: identify when the cap-50 eviction in checkRateLimit becomes a
 * bottleneck for the rate-limit Map.
 *
 * Notes:
 *  - We use a high RL_MAX (10M) and a long window so no caller is throttled.
 *  - Concurrency is capped at 200 to avoid socket exhaustion at 100K rps.
 *  - To get a Map.size measurement we hit a `tools/list` from N+1 distinct
 *    users (no good introspection of internal Map size exists by design);
 *    instead we treat the eviction-cost delta as the headline metric and
 *    derive the Map size deterministically from the run.
 */

import { startHost, makeToken, callPayload, postRpc, summarise, runWithConcurrency, writeResult, serverRssMb } from "../lib/host.js";

const N_USERS = 100_000;
const CONCURRENCY = 200;
const TOOL = "cf_zone_readiness_check";
const PARAMS = { domain_name: "loadtest.example.com", account_id: "acct-001" };

async function main() {
  console.log("[S1] booting kernel with relaxed rate-limit (10M req/h)");
  const host = await startHost({
    rateLimitMax: 10_000_000,
    rateLimitWindowMs: 60 * 60_000,
    port: 8801,
  });
  try {
    // Warmup so JIT / fetch agent is hot.
    const warm = makeToken("s1-warmup");
    for (let i = 0; i < 20; i++) {
      await postRpc(host.baseUrl, callPayload(i, TOOL, PARAMS), warm);
    }
    if (global.gc) global.gc();

    console.log(`[S1] firing 1 req for each of ${N_USERS} unique users (concurrency=${CONCURRENCY})`);
    const rssStartServer = (await serverRssMb(host.baseUrl)).rssMb;
    const rssStart = process.memoryUsage().rss / 1024 / 1024;
    const t0 = performance.now();
    const outcomes = await runWithConcurrency(N_USERS, CONCURRENCY, async (i) => {
      const token = makeToken(`s1-user-${i}`);
      return postRpc(host.baseUrl, callPayload(i, TOOL, PARAMS), token);
    });
    const elapsedMs = performance.now() - t0;
    const rssEnd = process.memoryUsage().rss / 1024 / 1024;
    const rssEndServer = (await serverRssMb(host.baseUrl)).rssMb;

    const latencies = outcomes.map((o) => o.latencyMs);
    const success = outcomes.filter((o) => o.status === "ok").length;
    const errors = outcomes.filter((o) => o.status !== "ok").length;
    const stats = summarise(latencies);

    // Single tools/call from user_100001 — should trigger eviction walk.
    // Measure 50 cold-eviction calls to average out fetch jitter.
    const evictionLatencies: number[] = [];
    for (let i = 0; i < 50; i++) {
      const token = makeToken(`s1-late-${i}`);
      const r = await postRpc(host.baseUrl, callPayload(999_000 + i, TOOL, PARAMS), token);
      evictionLatencies.push(r.latencyMs);
    }
    const evictionStats = summarise(evictionLatencies);

    const summary = {
      n_users: N_USERS,
      concurrency: CONCURRENCY,
      elapsed_ms: elapsedMs,
      throughput_rps: N_USERS / (elapsedMs / 1000),
      success,
      errors,
      latency_ms: stats,
      runner_rss_start_mb: rssStart,
      runner_rss_end_mb: rssEnd,
      runner_rss_growth_mb: rssEnd - rssStart,
      server_rss_start_mb: rssStartServer,
      server_rss_end_mb: rssEndServer,
      server_rss_growth_mb: rssEndServer - rssStartServer,
      rss_per_user_kb: ((rssEndServer - rssStartServer) * 1024) / N_USERS,
      // After all N_USERS calls, the rate-limit Map has N_USERS keys
      // (window 1h => no expiry). The 50 follow-up calls add 50 more
      // and each one walks up to 50 entries in the eviction loop.
      eviction_after_bloat_ms: evictionStats,
      headline: `Eviction cost p99 with ${N_USERS}-entry Map: ${evictionStats.p99.toFixed(1)}ms`,
    };

    console.log(`[S1] done: ${success}/${N_USERS} OK, ${errors} errors, ${summary.throughput_rps.toFixed(0)} rps`);
    console.log(`[S1] server RSS: ${rssStartServer.toFixed(1)} → ${rssEndServer.toFixed(1)} MB (+${(rssEndServer - rssStartServer).toFixed(1)} MB, ${summary.rss_per_user_kb.toFixed(2)} KB/user)`);
    console.log(`[S1] eviction p99: ${evictionStats.p99.toFixed(2)} ms, p50: ${evictionStats.p50.toFixed(2)} ms`);

    const path = writeResult("s1-rl-bloat", summary);
    console.log(`[S1] result → ${path}`);
  } finally {
    await host.stop();
  }
}

main().catch((err) => {
  console.error("[S1] FATAL:", err);
  process.exit(1);
});
