#!/usr/bin/env tsx
/**
 * CH-01 — Random provider failure injection (60s)
 *
 * During sustained load, every provider.get() call fails in one of 5 rotating
 * modes (PROVIDER_CHAOS=1): timeout / econnreset / HTTP-500 / malformed-JSON /
 * partial response. This exercises all chaos branches under real load.
 *
 * Measure: error type distribution, p99, RSS growth, GC events.
 * Goal: graceful degradation — no hung requests, every failure becomes a
 * clean JSON-RPC response.
 */

import {
  startHost,
  makeToken,
  callPayload,
  summarise,
  writeResult,
  serverRssMb,
  runWithConcurrency,
} from "../../load-test/lib/host.js";

const DURATION_MS = 60_000;
const CONCURRENCY = 20;
const N_REQUESTS = 1_200; // ~20 rps × 60s

interface ChaosOutcome {
  latencyMs: number;
  httpStatus: number;
  isError: boolean;
  errorCode: string | null;
  hung: boolean;
}

async function postChaos(
  baseUrl: string,
  payload: string,
  token: string,
): Promise<ChaosOutcome> {
  const start = performance.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10_000);
  try {
    const res = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: payload,
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    let body: { error?: { data?: { error?: string } }; result?: { isError?: boolean } } = {};
    try {
      body = await res.json() as typeof body;
    } catch {
      return {
        latencyMs: performance.now() - start,
        httpStatus: res.status,
        isError: true,
        errorCode: "malformed_response",
        hung: false,
      };
    }
    const latencyMs = performance.now() - start;
    const isError = body.error != null || body.result?.isError === true;
    const errorCode = body.error?.data?.error ?? (body.result?.isError ? "handler_error" : null);
    return { latencyMs, httpStatus: res.status, isError, errorCode, hung: false };
  } catch (err) {
    clearTimeout(timer);
    const latencyMs = performance.now() - start;
    const hung = (err as Error).name === "AbortError";
    return {
      latencyMs,
      httpStatus: 0,
      isError: true,
      errorCode: hung ? "hung_timeout" : "network_error",
      hung,
    };
  }
}

async function main(): Promise<void> {
  console.log("[CH-01] booting host with PROVIDER_CHAOS=1");
  const host = await startHost({
    port: 8901,
    rateLimitMax: 10_000_000,
    providerChaos: true,
    apiCallTimeoutMs: 200,
    exposeGc: true,
  });

  try {
    const token = makeToken("ch01-user");

    const rssStart = (await serverRssMb(host.baseUrl)).rssMb;
    const tStart = performance.now();
    const rssSamples: Array<{ tSec: number; rssMb: number }> = [{ tSec: 0, rssMb: rssStart }];
    let gcEvents = 0;

    const sampler = setInterval(async () => {
      try {
        const rss = await serverRssMb(host.baseUrl);
        rssSamples.push({ tSec: (performance.now() - tStart) / 1000, rssMb: rss.rssMb });
        if (gcEvents < 3) {
          await fetch(`${host.baseUrl}/__bench/gc`, { method: "POST" }).catch(() => undefined);
          gcEvents++;
        }
      } catch { /* ignore */ }
    }, 10_000);

    console.log(`[CH-01] firing ${N_REQUESTS} chaos requests (c=${CONCURRENCY})`);
    const t0 = performance.now();
    const outcomes = await runWithConcurrency(N_REQUESTS, CONCURRENCY, async (i) =>
      postChaos(host.baseUrl, callPayload(i, "cf_zone_readiness_check", { domain_name: "chaos01.example.com" }), token),
    );
    const elapsedMs = performance.now() - t0;

    clearInterval(sampler);
    try { await fetch(`${host.baseUrl}/__bench/gc`, { method: "POST" }); } catch { /* ignore */ }
    const rssEnd = (await serverRssMb(host.baseUrl)).rssMb;
    rssSamples.push({ tSec: (performance.now() - tStart) / 1000, rssMb: rssEnd });

    const stats = summarise(outcomes.map((o) => o.latencyMs));
    const hung = outcomes.filter((o) => o.hung).length;
    const isErrorCount = outcomes.filter((o) => o.isError).length;

    const errorCodeCounts: Record<string, number> = {};
    for (const o of outcomes) {
      const k = o.errorCode ?? "ok";
      errorCodeCounts[k] = (errorCodeCounts[k] ?? 0) + 1;
    }

    const rssGrowthMb = rssEnd - rssStart;
    const result = hung === 0 ? "PASS" : "FAIL";

    const summary = {
      scenario: "CH-01",
      duration_ms: elapsedMs,
      target_rps: N_REQUESTS / (DURATION_MS / 1000),
      actual_rps: N_REQUESTS / (elapsedMs / 1000),
      concurrency: CONCURRENCY,
      chaos_mode: "PROVIDER_CHAOS=1 (5-mode rotating: timeout/econnreset/500/malformed/partial)",
      total_requests: outcomes.length,
      is_error_count: isErrorCount,
      error_rate_pct: (isErrorCount / outcomes.length) * 100,
      hung_requests: hung,
      gc_events_triggered: gcEvents,
      latency: stats,
      error_code_distribution: errorCodeCounts,
      rss_start_mb: rssStart,
      rss_end_mb: rssEnd,
      rss_growth_mb: rssGrowthMb,
      rss_samples: rssSamples,
      result,
      headline: `CH-01: ${outcomes.length} reqs; ${hung} hung; p99=${stats.p99.toFixed(1)}ms; err_rate=${((isErrorCount / outcomes.length) * 100).toFixed(1)}%; RSS +${rssGrowthMb.toFixed(1)}MB; result=${result}`,
    };

    const path = writeResult("ch01-random-provider-failure", summary);
    console.log(`[CH-01] result → ${path}`);
    console.log(`[CH-01] ${summary.headline}`);
    console.log(`[CH-01] error distribution: ${JSON.stringify(errorCodeCounts)}`);
  } finally {
    await host.stop();
  }
}

main().catch((err) => { console.error("[CH-01] FATAL:", err); process.exit(1); });
