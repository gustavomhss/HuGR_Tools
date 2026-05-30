#!/usr/bin/env tsx
/**
 * S7 — Sink throughput
 *
 * Wire a metricsSink that sleeps 10 ms per record() call (3 records per
 * tool/call — inc(tool_calls), observe(tool_duration_ms), and on error
 * inc(tool_errors)).  Total sink-induced work per tools/call ≈ 30 ms.
 *
 * Fire 1000 tools/call.  Compare p99 to a no-sink baseline run.
 *
 * The kernel wraps sink calls in Promise.allSettled and returns the
 * result of that promise (W9-ALLSETTLED).  Critically, the response is
 * sent only AFTER recordToolMetrics finishes — so the slow sink WILL
 * inflate observed latency.
 *
 * We're not testing fire-and-forget here (that's a separate design
 * question); we're testing that a slow sink doesn't crash the kernel
 * and that the latency cost is exactly the sink delay (no extra hidden
 * overhead).
 */

import { startHost, makeToken, callPayload, postRpc, summarise, runWithConcurrency, writeResult } from "../lib/host.js";

const N = 1000;
const CONCURRENCY = 100;
const SINK_DELAY_MS = 10;
const TOOL = "cf_zone_readiness_check";
const PARAMS = { domain_name: "loadtest.example.com" };

async function runWithSink(sinkDelayMs: number, port: number, label: string) {
  console.log(`[S7] booting kernel with sink delay = ${sinkDelayMs} ms (${label})`);
  const host = await startHost({ port, rateLimitMax: 10_000_000, sinkDelayMs });
  try {
    const token = makeToken(`s7-${label}-user`);
    // Warmup
    for (let i = 0; i < 20; i++) {
      await postRpc(host.baseUrl, callPayload(i, TOOL, PARAMS), token);
    }
    const t0 = performance.now();
    const outcomes = await runWithConcurrency(N, CONCURRENCY, async (i) => {
      return postRpc(host.baseUrl, callPayload(i, TOOL, PARAMS), token);
    });
    const elapsedMs = performance.now() - t0;
    const ok = outcomes.filter((o) => o.status === "ok").length;
    const stats = summarise(outcomes.map((o) => o.latencyMs));
    console.log(`[S7] ${label}: p50=${stats.p50.toFixed(1)} ms, p99=${stats.p99.toFixed(1)} ms, rps=${(N / (elapsedMs / 1000)).toFixed(0)}`);
    return { sinkDelayMs, n: N, elapsedMs, rps: N / (elapsedMs / 1000), ok, errors: N - ok, latency: stats };
  } finally {
    await host.stop();
  }
}

async function main() {
  const baseline = await runWithSink(0, 8807, "baseline");
  const slow = await runWithSink(SINK_DELAY_MS, 8817, "slow-sink");

  const p99Delta = slow.latency.p99 - baseline.latency.p99;
  const dispatchBlocking = p99Delta > SINK_DELAY_MS * 1.5; // 3x sink delay implies blocking on all 3 sink calls

  const summary = {
    baseline,
    with_slow_sink: slow,
    sink_delay_ms: SINK_DELAY_MS,
    p99_delta_ms: p99Delta,
    dispatch_blocking: dispatchBlocking,
    headline: dispatchBlocking
      ? `Sink BLOCKS dispatch: p99 +${p99Delta.toFixed(1)} ms with ${SINK_DELAY_MS} ms sink (expected ≤${(SINK_DELAY_MS * 1.5).toFixed(0)} ms).`
      : `Sink overhead bounded: p99 +${p99Delta.toFixed(1)} ms with ${SINK_DELAY_MS} ms sink.`,
  };
  const path = writeResult("s7-sink-throughput", summary);
  console.log(`[S7] result → ${path}`);
}

main().catch((err) => { console.error("[S7] FATAL:", err); process.exit(1); });
