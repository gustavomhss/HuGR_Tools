#!/usr/bin/env tsx
/**
 * S2 — Bearer hash cost
 *
 * The hugrAuthIdentity provider hashes every bearer token with SHA-256
 * before using it as a cache key (so raw tokens never enter the in-memory
 * Map). We measure that overhead in two ways:
 *
 *  (a) Microbenchmark: hash 1000 unique bearers in-process and report
 *      per-call cost.  This isolates SHA-256 from the entire dispatch
 *      chain, which is dominated by network and zod parsing.
 *
 *  (b) End-to-end via the inline-JWT identity (which does base64-decode
 *      JSON.parse instead of SHA-256+introspect, so it gives us a baseline
 *      for the "auth path without hashing"); we compare 1000 unique tokens
 *      vs 1000 shared tokens to surface any cache benefit on the inline
 *      decoder path too.
 *
 * Goal: quantify SHA-256 hash overhead per request.
 *
 * Why we don't run hugrAuthIdentity end-to-end: it needs a live introspect
 * endpoint and that would dominate latency.  The microbenchmark is the
 * faithful measurement.
 */

import { startHost, makeToken, callPayload, postRpc, summarise, runWithConcurrency, writeResult } from "../lib/host.js";

const N = 1000;
const CONCURRENCY = 100;
const TOOL = "cf_zone_readiness_check";
const PARAMS = { domain_name: "loadtest.example.com" };

// --- Microbenchmark: SHA-256 over 1000 distinct bearer strings -------------
async function hashBearer(bearer: string): Promise<string> {
  const data = new TextEncoder().encode(bearer);
  const buf = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function microbench(): Promise<{ avgMs: number; p99Ms: number; latencies: number[] }> {
  // Use realistic-length tokens (~300 chars, similar to actual base64-encoded JWTs).
  const tokens = Array.from({ length: N }, (_, i) => makeToken(`s2-user-${i}-${"x".repeat(200)}`));
  // Warmup
  for (let i = 0; i < 50; i++) await hashBearer(tokens[i]!);
  const latencies: number[] = [];
  for (let i = 0; i < N; i++) {
    const t0 = performance.now();
    await hashBearer(tokens[i]!);
    latencies.push(performance.now() - t0);
  }
  const stats = summarise(latencies);
  return { avgMs: stats.avg, p99Ms: stats.p99, latencies };
}

async function main() {
  console.log("[S2] microbenchmark: SHA-256 over 1000 unique bearer-sized strings");
  const mb = await microbench();
  console.log(`[S2] SHA-256 avg=${mb.avgMs.toFixed(4)} ms, p99=${mb.p99Ms.toFixed(4)} ms`);

  console.log("[S2] booting kernel (inline-JWT, no SHA-256) for E2E comparison");
  const host = await startHost({ port: 8802, rateLimitMax: 10_000_000 });
  try {
    // Unique-token run.
    console.log(`[S2] firing ${N} requests with ${N} unique tokens`);
    let t0 = performance.now();
    const unique = await runWithConcurrency(N, CONCURRENCY, async (i) => {
      const token = makeToken(`s2-unique-${i}`);
      return postRpc(host.baseUrl, callPayload(i, TOOL, PARAMS), token);
    });
    const uniqueElapsedMs = performance.now() - t0;

    // Shared-token run.
    const shared = makeToken("s2-shared-user");
    console.log(`[S2] firing ${N} requests with 1 shared token`);
    t0 = performance.now();
    const sharedOutcomes = await runWithConcurrency(N, CONCURRENCY, async (i) => {
      return postRpc(host.baseUrl, callPayload(i, TOOL, PARAMS), shared);
    });
    const sharedElapsedMs = performance.now() - t0;

    const uniqueStats = summarise(unique.map((o) => o.latencyMs));
    const sharedStats = summarise(sharedOutcomes.map((o) => o.latencyMs));

    const summary = {
      microbench_sha256: {
        n: N,
        avg_ms: mb.avgMs,
        p50_ms: summarise(mb.latencies).p50,
        p99_ms: mb.p99Ms,
        notes: "Per-call SHA-256 over a ~300-char base64-style bearer.",
      },
      e2e_unique: {
        n: N,
        elapsed_ms: uniqueElapsedMs,
        rps: N / (uniqueElapsedMs / 1000),
        latency: uniqueStats,
      },
      e2e_shared: {
        n: N,
        elapsed_ms: sharedElapsedMs,
        rps: N / (sharedElapsedMs / 1000),
        latency: sharedStats,
      },
      hash_overhead_ms_per_req: mb.avgMs,
      headline: `SHA-256 cost ~${mb.avgMs.toFixed(3)} ms/req (microbench); negligible vs ${uniqueStats.p50.toFixed(1)} ms p50 round-trip.`,
    };
    const path = writeResult("s2-bearer-hash", summary);
    console.log(`[S2] result → ${path}`);
  } finally {
    await host.stop();
  }
}

main().catch((err) => { console.error("[S2] FATAL:", err); process.exit(1); });
