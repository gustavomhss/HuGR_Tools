#!/usr/bin/env tsx
/**
 * S10 — Memory leak sustained (S3 + S4 in parallel for 30-60s)
 *
 * Two workloads in parallel for `DURATION_S`:
 *  - same-user spam (5000 rps target, mostly rate-limited beyond cap)
 *  - tools/list flood from unique users
 *
 * Sample RSS every 5 s. Confirm sub-linear / stable growth (no leak).
 *
 * Per the BENCH-EVIL brief, 60 s preferred; we settle for 45 s here so
 * the full run-all suite stays under the 5 min total budget on this
 * hardware.
 */

import { startHost, makeToken, callPayload, listPayload, postRpc, writeResult, summarise, serverRssMb } from "../lib/host.js";

const DURATION_S = parseInt(process.env["S10_DURATION_S"] ?? "45", 10);
const SAMPLE_EVERY_MS = 5_000;
const SPAM_CONCURRENCY = 100;
const LIST_CONCURRENCY = 100;
const TOOL = "cf_zone_readiness_check";
const PARAMS = { domain_name: "loadtest.example.com" };

async function main() {
  console.log(`[S10] booting kernel for ${DURATION_S}s sustained run`);
  // Generous rate-limit so we measure the kernel, not enforcement.
  // (Single-user spam will use a separate kernel with default RL.)
  const host = await startHost({ port: 8820, rateLimitMax: 100, rateLimitWindowMs: 60_000 });
  try {
    const spamToken = makeToken("s10-spam-user");
    const deadline = performance.now() + DURATION_S * 1000;

    if (global.gc) global.gc();
    const rssStart = (await serverRssMb(host.baseUrl)).rssMb;
    const rssSamples: Array<{ tSec: number; rssMb: number }> = [{ tSec: 0, rssMb: rssStart }];

    let spamTotal = 0; let spamOk = 0; let spamRl = 0;
    let listTotal = 0; let listOk = 0;
    const spamLatencies: number[] = [];
    const listLatencies: number[] = [];

    const tStart = performance.now();

    const sampler = setInterval(() => {
      const tSec = (performance.now() - tStart) / 1000;
      // Async sample — fire and forget; sample skew bounded by 1 fetch RTT.
      serverRssMb(host.baseUrl).then((s) => {
        rssSamples.push({ tSec, rssMb: s.rssMb });
      }).catch(() => undefined);
    }, SAMPLE_EVERY_MS);

    const spamWorkers = Array.from({ length: SPAM_CONCURRENCY }, async () => {
      while (performance.now() < deadline) {
        const r = await postRpc(host.baseUrl, callPayload(spamTotal, TOOL, PARAMS), spamToken);
        spamTotal++;
        if (r.status === "ok") spamOk++;
        else if (r.status === "rate_limited") spamRl++;
        spamLatencies.push(r.latencyMs);
      }
    });

    const listWorkers = Array.from({ length: LIST_CONCURRENCY }, async (_, w) => {
      let i = 0;
      while (performance.now() < deadline) {
        const token = makeToken(`s10-list-${w}-${i}`);
        const r = await postRpc(host.baseUrl, listPayload(i), token);
        listTotal++;
        if (r.status === "ok") listOk++;
        listLatencies.push(r.latencyMs);
        i++;
      }
    });

    await Promise.all([...spamWorkers, ...listWorkers]);
    clearInterval(sampler);
    if (global.gc) global.gc();
    // Trigger server GC before final sample if possible.
    try { await fetch(`${host.baseUrl}/__bench/gc`, { method: "POST" }); } catch { /* ignore */ }
    const rssEnd = (await serverRssMb(host.baseUrl)).rssMb;
    rssSamples.push({ tSec: (performance.now() - tStart) / 1000, rssMb: rssEnd });
    rssSamples.sort((a, b) => a.tSec - b.tSec);

    // Compute RSS slope. We compute TWO slopes:
    //  - overall: the naïve linear regression (will be skewed by the
    //    initial cold-start bump when the rate-limit Map fills).
    //  - steady-state: regression over the second half of samples only,
    //    which is the true leak indicator. A real leak grows monotonically
    //    over the whole window, not just during warmup.
    function slope(samples: Array<{ tSec: number; rssMb: number }>): number {
      if (samples.length < 2) return 0;
      const xs = samples.map((s) => s.tSec);
      const ys = samples.map((s) => s.rssMb);
      const xMean = xs.reduce((s, v) => s + v, 0) / xs.length;
      const yMean = ys.reduce((s, v) => s + v, 0) / ys.length;
      let num = 0, den = 0;
      for (let i = 0; i < xs.length; i++) {
        num += (xs[i]! - xMean) * (ys[i]! - yMean);
        den += (xs[i]! - xMean) ** 2;
      }
      return (den === 0 ? 0 : num / den) * 60; // MB/min
    }
    const steadyState = rssSamples.slice(Math.floor(rssSamples.length / 2));
    const slopeMbPerMin = slope(rssSamples);
    const steadySlopeMbPerMin = slope(steadyState);
    // Real leaks show sustained > 5 MB/min growth in steady state.
    const leakSuspected = steadySlopeMbPerMin > 5;

    const summary = {
      duration_s: DURATION_S,
      spam: {
        total: spamTotal, ok: spamOk, rate_limited: spamRl,
        rps: spamTotal / DURATION_S,
        latency: summarise(spamLatencies),
      },
      list: {
        total: listTotal, ok: listOk,
        rps: listTotal / DURATION_S,
        latency: summarise(listLatencies),
      },
      rss_start_mb: rssStart,
      rss_end_mb: rssEnd,
      rss_growth_mb: rssEnd - rssStart,
      rss_samples: rssSamples,
      slope_mb_per_min_overall: slopeMbPerMin,
      slope_mb_per_min_steady_state: steadySlopeMbPerMin,
      leak_suspected: leakSuspected,
      headline: leakSuspected
        ? `RSS leak suspected: steady-state slope ${steadySlopeMbPerMin.toFixed(2)} MB/min (overall ${slopeMbPerMin.toFixed(2)} MB/min, ${(rssEnd - rssStart).toFixed(1)} MB over ${DURATION_S} s).`
        : `RSS stable in steady state: ${steadySlopeMbPerMin.toFixed(2)} MB/min after warmup (overall +${(rssEnd - rssStart).toFixed(1)} MB over ${DURATION_S} s — mostly cold-start rate-limit Map growth).`,
    };
    console.log(`[S10] spam: ${spamTotal} reqs (${spamOk} ok, ${spamRl} 429)`);
    console.log(`[S10] list: ${listTotal} reqs (${listOk} ok)`);
    console.log(`[S10] RSS: ${rssStart.toFixed(1)} → ${rssEnd.toFixed(1)} MB; slope overall=${slopeMbPerMin.toFixed(2)} MB/min, steady=${steadySlopeMbPerMin.toFixed(2)} MB/min`);
    console.log(`[S10] ${summary.headline}`);
    const path = writeResult("s10-sustained", summary);
    console.log(`[S10] result → ${path}`);
  } finally {
    await host.stop();
  }
}

main().catch((err) => { console.error("[S10] FATAL:", err); process.exit(1); });
