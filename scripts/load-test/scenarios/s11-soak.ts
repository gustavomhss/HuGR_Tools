#!/usr/bin/env tsx
/**
 * S11 — 5-minute soak test
 *
 * Sustain ~200 rps for 5 minutes (60 000 requests total). Sample kernel
 * RSS / heap every 30 s via `/__bench/rss`. Goal: prove no slow leak under
 * sustained load — RSS should stabilise, not grow linearly.
 *
 * Why this matters: BENCH-EVIL-1 showed acute spikes (S1, S5); we now
 * stress steady-state to flush out slow-burn leaks (e.g. bearer cache,
 * rate-limit Map entries, sink buffers, undici socket pool).
 *
 * Output: results/s11-soak-<ts>.json with the full RSS time-series.
 */

import {
  startHost,
  makeToken,
  listPayload,
  callPayload,
  postRpc,
  summarise,
  serverRssMb,
  writeResult,
} from "../lib/host.js";

const TARGET_RPS = 200;
const DURATION_MS = 5 * 60 * 1000; // 5 minutes
const CONCURRENCY = 50; // 50 workers × ~4 rps each ≈ 200 rps
const SAMPLE_INTERVAL_MS = 30_000;

async function main(): Promise<void> {
  console.log(`[S11] booting host on :8811 (no rate-limit ceiling)`);
  const host = await startHost({ port: 8811, rateLimitMax: 10_000_000 });

  try {
    // RSS time-series sampler (runs concurrently with the load)
    const samples: Array<{ tMs: number; rssMb: number; heapUsedMb: number; heapTotalMb: number }> = [];
    const startTs = performance.now();
    const sampler = setInterval(async () => {
      try {
        const s = await serverRssMb(host.baseUrl);
        const tMs = Math.round(performance.now() - startTs);
        samples.push({ tMs, rssMb: s.rssMb, heapUsedMb: s.heapUsedMb, heapTotalMb: s.heapTotalMb });
        console.log(`[S11] +${(tMs / 1000).toFixed(0)}s rss=${s.rssMb.toFixed(1)}MB heap=${s.heapUsedMb.toFixed(1)}/${s.heapTotalMb.toFixed(1)}MB`);
      } catch (err) {
        console.warn(`[S11] sample failed: ${err}`);
      }
    }, SAMPLE_INTERVAL_MS);

    // Capture t=0 sample immediately
    const first = await serverRssMb(host.baseUrl);
    samples.push({ tMs: 0, rssMb: first.rssMb, heapUsedMb: first.heapUsedMb, heapTotalMb: first.heapTotalMb });

    console.log(`[S11] running soak: ${TARGET_RPS} rps × ${DURATION_MS / 1000}s with ${CONCURRENCY} workers`);

    // Per-worker rate limiting: each worker fires ~TARGET_RPS/CONCURRENCY rps
    const perWorkerIntervalMs = 1000 / (TARGET_RPS / CONCURRENCY);

    const latencies: number[] = [];
    let ok = 0;
    let errs = 0;
    let rl = 0;
    const deadline = startTs + DURATION_MS;
    let counter = 0;

    const workers = Array.from({ length: CONCURRENCY }, async (_v, w) => {
      const token = makeToken(`s11-user-${w}`);
      while (performance.now() < deadline) {
        const tStart = performance.now();
        const id = ++counter;
        const payload = id % 4 === 0
          ? listPayload(id)
          : callPayload(id, "cf_zone_readiness_check", { domain_name: "soak.example.com" });
        const out = await postRpc(host.baseUrl, payload, token);
        latencies.push(out.latencyMs);
        if (out.status === "ok") ok++;
        else if (out.status === "rate_limited") rl++;
        else errs++;
        // Pace ourselves
        const elapsed = performance.now() - tStart;
        const wait = Math.max(0, perWorkerIntervalMs - elapsed);
        if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      }
    });

    await Promise.all(workers);
    clearInterval(sampler);

    // Take one final sample after load stops
    const final = await serverRssMb(host.baseUrl);
    samples.push({
      tMs: Math.round(performance.now() - startTs),
      rssMb: final.rssMb,
      heapUsedMb: final.heapUsedMb,
      heapTotalMb: final.heapTotalMb,
    });

    const elapsedMs = performance.now() - startTs;
    const stats = summarise(latencies);
    const rssStart = samples[0]?.rssMb ?? 0;
    const rssEnd = samples[samples.length - 1]?.rssMb ?? 0;
    const rssGrowthMb = rssEnd - rssStart;

    // Linear-regression slope on the post-warmup samples (first sample dropped)
    const series = samples.slice(1);
    let slopeMbPerMin = 0;
    if (series.length >= 2) {
      const n = series.length;
      const sumX = series.reduce((s, v) => s + v.tMs, 0);
      const sumY = series.reduce((s, v) => s + v.rssMb, 0);
      const sumXY = series.reduce((s, v) => s + v.tMs * v.rssMb, 0);
      const sumXX = series.reduce((s, v) => s + v.tMs * v.tMs, 0);
      const slopePerMs = (n * sumXY - sumX * sumY) / (n * sumXX - sumX * sumX || 1);
      slopeMbPerMin = slopePerMs * 60_000;
    }

    const summary = {
      target_rps: TARGET_RPS,
      duration_ms: elapsedMs,
      concurrency: CONCURRENCY,
      total_requests: latencies.length,
      ok,
      errors: errs,
      rate_limited: rl,
      rps: latencies.length / (elapsedMs / 1000),
      latency: stats,
      rss_start_mb: rssStart,
      rss_end_mb: rssEnd,
      rss_growth_mb: rssGrowthMb,
      rss_slope_mb_per_min: slopeMbPerMin,
      samples,
      headline: `${latencies.length} reqs over ${(elapsedMs / 60_000).toFixed(2)} min; p99=${stats.p99.toFixed(1)} ms; RSS ${rssStart.toFixed(1)}→${rssEnd.toFixed(1)} MB (slope ${slopeMbPerMin >= 0 ? "+" : ""}${slopeMbPerMin.toFixed(2)} MB/min)`,
    };
    const path = writeResult("s11-soak", summary);
    console.log(`[S11] result → ${path}`);
    console.log(`[S11] ${summary.headline}`);
  } finally {
    await host.stop();
  }
}

main().catch((err) => { console.error("[S11] FATAL:", err); process.exit(1); });
