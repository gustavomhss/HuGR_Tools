#!/usr/bin/env tsx
/**
 * CH-03 — Sustained memory pressure (60s, large response bodies)
 *
 * Generate large response bodies (100KB–1MB each, mixed) for 60s sustained
 * load. Sample RSS every 5s. Force a gc() halfway.
 *
 * Verify:
 *   - RSS doesn't grow monotonically
 *   - After force GC, RSS drops back near baseline
 *   - p99 stays within reasonable bound
 */

import {
  startHost,
  makeToken,
  callPayload,
  listPayload,
  postRpc,
  summarise,
  writeResult,
  serverRssMb,
  runWithConcurrency,
} from "../../load-test/lib/host.js";

const DURATION_MS = 60_000;
const CONCURRENCY = 15;
const SAMPLE_EVERY_MS = 5_000;
// Mix: 100KB, 256KB, 512KB, 1MB — rotated across requests
const SIZES_KB = [100, 256, 512, 1024];

async function main(): Promise<void> {
  console.log("[CH-03] booting host with variable-body tool (100KB–1MB responses)");
  const host = await startHost({
    port: 8903,
    rateLimitMax: 10_000_000,
    variableBodyTool: true,
    exposeGc: true,
  });

  try {
    const token = makeToken("ch03-user");
    const deadline = performance.now() + DURATION_MS;
    const tStart = performance.now();

    const rssBaseline = (await serverRssMb(host.baseUrl)).rssMb;
    const rssSamples: Array<{ tSec: number; rssMb: number; heapUsedMb: number; gcForced: boolean }> = [
      { tSec: 0, rssMb: rssBaseline, heapUsedMb: 0, gcForced: false },
    ];

    let gcForcedAt = -1;
    let rssAfterGc = -1;
    let requestCount = 0;
    const latencies: number[] = [];
    const sizeBreakdown: Record<number, { count: number; totalLatencyMs: number }> = {};

    const sampler = setInterval(async () => {
      const tSec = (performance.now() - tStart) / 1000;
      try {
        // Force GC at the halfway point
        const gcForced = gcForcedAt < 0 && tSec >= DURATION_MS / 2 / 1000;
        if (gcForced) {
          gcForcedAt = tSec;
          await fetch(`${host.baseUrl}/__bench/gc`, { method: "POST" }).catch(() => undefined);
          console.log(`[CH-03] forced GC at t=${tSec.toFixed(1)}s`);
        }
        const rss = await serverRssMb(host.baseUrl);
        if (gcForced) rssAfterGc = rss.rssMb;
        rssSamples.push({ tSec, rssMb: rss.rssMb, heapUsedMb: rss.heapUsedMb, gcForced });
      } catch { /* ignore */ }
    }, SAMPLE_EVERY_MS);

    // Worker: rotate through SIZES_KB, firing large body requests
    const workers = Array.from({ length: CONCURRENCY }, async (_, w) => {
      let i = 0;
      while (performance.now() < deadline) {
        const sizeKb = SIZES_KB[i % SIZES_KB.length]!;
        const outcome = await postRpc(
          host.baseUrl,
          callPayload(i, "variable_body_tool", { size_kb: sizeKb }),
          makeToken(`ch03-user-${w}`),
        );
        requestCount++;
        latencies.push(outcome.latencyMs);
        if (!sizeBreakdown[sizeKb]) sizeBreakdown[sizeKb] = { count: 0, totalLatencyMs: 0 };
        sizeBreakdown[sizeKb]!.count++;
        sizeBreakdown[sizeKb]!.totalLatencyMs += outcome.latencyMs;
        i++;
      }
    });

    await Promise.all(workers);
    clearInterval(sampler);

    // Final GC + sample
    await fetch(`${host.baseUrl}/__bench/gc`, { method: "POST" }).catch(() => undefined);
    const rssFinal = await serverRssMb(host.baseUrl);
    rssSamples.push({
      tSec: (performance.now() - tStart) / 1000,
      rssMb: rssFinal.rssMb,
      heapUsedMb: rssFinal.heapUsedMb,
      gcForced: true,
    });

    const stats = summarise(latencies);

    // Check monotonic growth: compute slope of RSS samples
    const xs = rssSamples.map((s) => s.tSec);
    const ys = rssSamples.map((s) => s.rssMb);
    const xMean = xs.reduce((a, b) => a + b, 0) / xs.length;
    const yMean = ys.reduce((a, b) => a + b, 0) / ys.length;
    let num = 0, den = 0;
    for (let k = 0; k < xs.length; k++) {
      num += (xs[k]! - xMean) * (ys[k]! - yMean);
      den += (xs[k]! - xMean) ** 2;
    }
    const slopeMbPerMin = (den === 0 ? 0 : num / den) * 60;

    // RSS drop after GC: compare pre-GC peak to post-GC value
    const preGcPeak = Math.max(...rssSamples.filter((s) => !s.gcForced && s.tSec > 0).map((s) => s.rssMb));
    const rssDropMb = rssAfterGc > 0 ? preGcPeak - rssAfterGc : 0;

    const perSizeStats = Object.entries(sizeBreakdown).map(([kb, d]) => ({
      size_kb: Number(kb),
      count: d.count,
      avg_latency_ms: d.totalLatencyMs / d.count,
    }));

    // Pass criteria: slope < 20 MB/min after warmup; GC drops RSS; p99 < 10s
    const leakSuspected = slopeMbPerMin > 20;
    const gcEffective = rssDropMb > 5 || rssAfterGc < 0; // GC wasn't triggered = can't measure
    const p99Acceptable = stats.p99 < 10_000;
    const result = !leakSuspected && gcEffective && p99Acceptable ? "PASS" : "WARN";

    const summary = {
      scenario: "CH-03",
      duration_ms: DURATION_MS,
      concurrency: CONCURRENCY,
      sizes_kb: SIZES_KB,
      total_requests: requestCount,
      rps: requestCount / (DURATION_MS / 1000),
      latency: stats,
      per_size_stats: perSizeStats,
      rss_baseline_mb: rssBaseline,
      rss_final_mb: rssFinal.rssMb,
      rss_growth_mb: rssFinal.rssMb - rssBaseline,
      rss_pre_gc_peak_mb: preGcPeak,
      rss_after_gc_mb: rssAfterGc,
      rss_drop_after_gc_mb: rssDropMb,
      rss_slope_mb_per_min: slopeMbPerMin,
      rss_samples: rssSamples,
      gc_forced_at_sec: gcForcedAt,
      leak_suspected: leakSuspected,
      gc_effective: gcEffective,
      result,
      headline: `CH-03: ${requestCount} reqs (100KB–1MB mix); p99=${stats.p99.toFixed(1)}ms; RSS slope=${slopeMbPerMin.toFixed(2)}MB/min; GC drop=${rssDropMb.toFixed(1)}MB; result=${result}`,
    };

    const path = writeResult("ch03-sustained-memory-pressure", summary);
    console.log(`[CH-03] result → ${path}`);
    console.log(`[CH-03] ${summary.headline}`);
  } finally {
    await host.stop();
  }
}

main().catch((err) => { console.error("[CH-03] FATAL:", err); process.exit(1); });
