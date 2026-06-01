#!/usr/bin/env tsx
/**
 * S14 — Provider client churn
 *
 * buildProvider(user, env) is called PER REQUEST. In production this can
 * allocate a fresh Cloudflare SDK client (or AWS SDK pool entry) each
 * time. We hit the kernel with 10 000 requests from 10 000 unique users
 * and:
 *   - Track RSS/heap before, mid (5 000 reqs), and after
 *   - Force GC at the end (worker-host must be started with --expose-gc)
 *   - Resample RSS after GC to see how much settles
 *
 * If buildProvider leaks per call, we'll see post-GC heap stay elevated.
 */

import {
  startHost,
  makeToken,
  callPayload,
  postRpc,
  summarise,
  serverRssMb,
  runWithConcurrency,
  writeResult,
} from "../lib/host.js";

const TOTAL_REQUESTS = 10_000;
const CONCURRENCY = 50;

async function main(): Promise<void> {
  console.log("[S14] booting host with --expose-gc");
  const host = await startHost({ port: 8814, rateLimitMax: 10_000_000, exposeGc: true });

  try {
    const before = await serverRssMb(host.baseUrl);
    console.log(`[S14] pre-load: rss=${before.rssMb.toFixed(1)} MB heap=${before.heapUsedMb.toFixed(1)} MB`);

    const t0 = performance.now();
    // Capture the mid-load RSS snapshot in already-formatted shape. We store
    // the final `{ rss_mb, heap_used_mb }` object (or null) directly rather
    // than the raw sample: the snapshot is assigned inside the async closure
    // below, and control-flow analysis can't see that mutation — reading a
    // raw-typed `let` afterwards collapses its truthy branch to `never`.
    let midMemory: { rss_mb: number; heap_used_mb: number } | null = null;
    let counter = 0;

    const outcomes = await runWithConcurrency(TOTAL_REQUESTS, CONCURRENCY, async (i) => {
      // Unique user per request → unique provider construction
      const token = makeToken(`s14-user-${i}`);
      const out = await postRpc(host.baseUrl, callPayload(i, "cf_zone_readiness_check", { domain_name: "churn.example.com" }), token);
      counter++;
      if (counter === Math.floor(TOTAL_REQUESTS / 2) && !midMemory) {
        const sample = await serverRssMb(host.baseUrl);
        midMemory = { rss_mb: sample.rssMb, heap_used_mb: sample.heapUsedMb };
      }
      return out;
    });

    const elapsedMs = performance.now() - t0;
    const beforeGc = await serverRssMb(host.baseUrl);

    // Trigger GC
    console.log("[S14] requesting GC via /__bench/gc");
    const gcRes = await fetch(`${host.baseUrl}/__bench/gc`, { method: "POST" });
    const gcBody = await gcRes.json() as { gced: boolean };
    console.log(`[S14] gc available=${gcBody.gced}`);
    await new Promise((r) => setTimeout(r, 500));
    const afterGc = await serverRssMb(host.baseUrl);

    const ok = outcomes.filter((o) => o.status === "ok").length;
    const errs = outcomes.filter((o) => o.status === "error").length;
    const stats = summarise(outcomes.map((o) => o.latencyMs));

    const summary = {
      total_requests: TOTAL_REQUESTS,
      concurrency: CONCURRENCY,
      elapsed_ms: elapsedMs,
      rps: TOTAL_REQUESTS / (elapsedMs / 1000),
      ok,
      errors: errs,
      latency: stats,
      memory: {
        before: { rss_mb: before.rssMb, heap_used_mb: before.heapUsedMb },
        mid: midMemory,
        end_before_gc: { rss_mb: beforeGc.rssMb, heap_used_mb: beforeGc.heapUsedMb },
        end_after_gc: { rss_mb: afterGc.rssMb, heap_used_mb: afterGc.heapUsedMb },
        gc_recovered_heap_mb: beforeGc.heapUsedMb - afterGc.heapUsedMb,
        rss_growth_after_gc_mb: afterGc.rssMb - before.rssMb,
        gc_available: gcBody.gced,
      },
      headline: `${TOTAL_REQUESTS} reqs, ${TOTAL_REQUESTS} unique users; heap ${before.heapUsedMb.toFixed(1)}→${beforeGc.heapUsedMb.toFixed(1)}→${afterGc.heapUsedMb.toFixed(1)} MB (pre/post-load/post-GC); RSS settled at +${(afterGc.rssMb - before.rssMb).toFixed(1)} MB`,
    };
    const path = writeResult("s14-provider-churn", summary);
    console.log(`[S14] result → ${path}`);
    console.log(`[S14] ${summary.headline}`);
  } finally {
    await host.stop();
  }
}

main().catch((err) => { console.error("[S14] FATAL:", err); process.exit(1); });
