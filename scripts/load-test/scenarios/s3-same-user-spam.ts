#!/usr/bin/env tsx
/**
 * S3 — Concurrent same-user spam
 *
 * 1 user, 5000 requests, max concurrency. The kernel's default cap is
 * 100 req / 60 s per user — verify:
 *  - exactly 100 succeed in the window
 *  - the remaining 4900 are rate_limited (no leakage past the cap)
 *  - error responses arrive fast (no resource leak)
 *
 * We use a fresh kernel with the DEFAULT policy (100/60s) to test the
 * enforcement boundary.
 */

import { startHost, makeToken, callPayload, postRpc, summarise, runWithConcurrency, writeResult } from "../lib/host.js";

const N = 5000;
const CONCURRENCY = 500;
const TOOL = "cf_zone_readiness_check";
const PARAMS = { domain_name: "loadtest.example.com" };
const EXPECTED_CAP = 100;

async function main() {
  console.log("[S3] booting kernel with default rate-limit (100/60s)");
  const host = await startHost({
    port: 8803,
    rateLimitMax: EXPECTED_CAP,
    rateLimitWindowMs: 60_000,
  });
  try {
    const token = makeToken("s3-spam-user");
    console.log(`[S3] firing ${N} requests from 1 user (cap=${EXPECTED_CAP}/60s)`);

    const t0 = performance.now();
    const outcomes = await runWithConcurrency(N, CONCURRENCY, async (i) => {
      return postRpc(host.baseUrl, callPayload(i, TOOL, PARAMS), token);
    });
    const elapsedMs = performance.now() - t0;

    const ok = outcomes.filter((o) => o.status === "ok").length;
    const rateLimited = outcomes.filter((o) => o.status === "rate_limited").length;
    const other = outcomes.filter((o) => o.status === "error").length;

    const okLat = summarise(outcomes.filter((o) => o.status === "ok").map((o) => o.latencyMs));
    const rlLat = summarise(outcomes.filter((o) => o.status === "rate_limited").map((o) => o.latencyMs));

    // Correctness check: cap enforcement
    const capRespected = ok === EXPECTED_CAP;

    const summary = {
      n_requests: N,
      concurrency: CONCURRENCY,
      cap: EXPECTED_CAP,
      elapsed_ms: elapsedMs,
      rps: N / (elapsedMs / 1000),
      ok,
      rate_limited: rateLimited,
      other_errors: other,
      cap_respected: capRespected,
      cap_overage: ok - EXPECTED_CAP,
      latency_ok: okLat,
      latency_rate_limited: rlLat,
      headline: capRespected
        ? `Cap enforced exactly: ${ok}/${EXPECTED_CAP} OK, ${rateLimited} 429.`
        : `WARN: ${ok} succeeded vs cap ${EXPECTED_CAP} — possible race / leak.`,
    };
    console.log(`[S3] ok=${ok}, rate_limited=${rateLimited}, other=${other}, cap_overage=${ok - EXPECTED_CAP}`);
    console.log(`[S3] ${summary.headline}`);
    const path = writeResult("s3-same-user-spam", summary);
    console.log(`[S3] result → ${path}`);
  } finally {
    await host.stop();
  }
}

main().catch((err) => { console.error("[S3] FATAL:", err); process.exit(1); });
