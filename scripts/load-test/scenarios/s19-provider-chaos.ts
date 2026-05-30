#!/usr/bin/env tsx
/**
 * S19 — Catastrophic provider chain
 *
 * Boot kernel with PROVIDER_CHAOS=1 — every provider.get() fails in one
 * of 5 modes, deterministically rotating:
 *   0. timeout (sleep > API_CALL_TIMEOUT_MS, then throw ETIMEDOUT)
 *   1. ECONNRESET network error
 *   2. HTTP 500 upstream error
 *   3. Malformed JSON (parser throw)
 *   4. Partial response (missing `result`)
 *
 * Fire 5 000 tools/call requests. Measure:
 *   - All failures bubble to ToolExecutionError → response.isError=true
 *   - No request hangs forever
 *   - p99 stays bounded
 *   - Per-error-type response distribution
 */

import { startHost, makeToken, callPayload, summarise, writeResult, runWithConcurrency } from "../lib/host.js";

const N_REQUESTS = 5_000;
const CONCURRENCY = 50;
// Short API_CALL_TIMEOUT_MS so the chaos "timeout" mode trips realistically
// inside this test (kernel-side timeout is process-wide; we just need the
// provider's internal sleep to be visible as latency).
const API_CALL_TIMEOUT_MS = 100;

async function postWithTimeout(baseUrl: string, payload: string, token: string, overallTimeoutMs = 30_000): Promise<{ latencyMs: number; httpStatus: number; isError: boolean; errorCode: string | null; hung: boolean }> {
  const start = performance.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), overallTimeoutMs);
  try {
    const res = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: payload,
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    const body = await res.json() as { error?: { data?: { error?: string } }; result?: { isError?: boolean } };
    const latencyMs = performance.now() - start;
    const isError = body.error != null || body.result?.isError === true;
    const errorCode = body.error?.data?.error ?? (body.result?.isError ? "handler_error" : null);
    return { latencyMs, httpStatus: res.status, isError, errorCode, hung: false };
  } catch (err) {
    clearTimeout(timer);
    const latencyMs = performance.now() - start;
    const hung = (err as Error).name === "AbortError";
    return { latencyMs, httpStatus: 0, isError: true, errorCode: hung ? "hung" : "network_error", hung };
  }
}

async function main(): Promise<void> {
  console.log("[S19] booting host with PROVIDER_CHAOS=1");
  const host = await startHost({
    port: 8819,
    rateLimitMax: 10_000_000,
    providerChaos: true,
    apiCallTimeoutMs: API_CALL_TIMEOUT_MS,
  });
  try {
    const token = makeToken("s19-user");
    console.log(`[S19] firing ${N_REQUESTS} chaos requests, c=${CONCURRENCY}`);

    const t0 = performance.now();
    const outcomes = await runWithConcurrency(N_REQUESTS, CONCURRENCY, async (i) =>
      postWithTimeout(host.baseUrl, callPayload(i, "cf_zone_readiness_check", { domain_name: "chaos.example.com" }), token),
    );
    const elapsedMs = performance.now() - t0;

    const stats = summarise(outcomes.map((o) => o.latencyMs));
    const hung = outcomes.filter((o) => o.hung).length;
    const isErrorCount = outcomes.filter((o) => o.isError).length;
    const cleanResponses = outcomes.length - hung;

    // Bucket by errorCode
    const errorCodeCounts: Record<string, number> = {};
    for (const o of outcomes) {
      const k = o.errorCode ?? "ok";
      errorCodeCounts[k] = (errorCodeCounts[k] ?? 0) + 1;
    }

    const summary = {
      n_requests: N_REQUESTS,
      concurrency: CONCURRENCY,
      api_call_timeout_ms: API_CALL_TIMEOUT_MS,
      elapsed_ms: elapsedMs,
      rps: N_REQUESTS / (elapsedMs / 1000),
      latency: stats,
      hung_requests: hung,
      clean_responses: cleanResponses,
      is_error_count: isErrorCount,
      error_code_distribution: errorCodeCounts,
      headline: `5K chaos reqs; ${hung} hung (target: 0); ${cleanResponses}/${N_REQUESTS} clean responses; p99=${stats.p99.toFixed(1)} ms; error codes: ${Object.entries(errorCodeCounts).map(([k, v]) => `${k}=${v}`).join(", ")}`,
    };
    const path = writeResult("s19-provider-chaos", summary);
    console.log(`[S19] result → ${path}`);
    console.log(`[S19] ${summary.headline}`);
  } finally {
    await host.stop();
  }
}

main().catch((err) => { console.error("[S19] FATAL:", err); process.exit(1); });
