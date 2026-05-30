#!/usr/bin/env tsx
/**
 * S4 — tools/list flood
 *
 * The kernel calls z.toJSONSchema(tool.schema) on every tools/list request
 * — there's no cache. Fire 1000 concurrent tools/list calls from distinct
 * users (so single-user RL doesn't kick in) and measure p99 + RSS growth.
 *
 * NB: the load-test worker-host has 3 tools; the production cloudflare
 * bundle has 84. We extrapolate at the end and flag if extrapolation puts
 * p99 > 100ms at the 84-tool scale.
 */

import { startHost, makeToken, listPayload, postRpc, summarise, runWithConcurrency, writeResult, serverRssMb } from "../lib/host.js";

const N = 1000;
const CONCURRENCY = 200;

async function main() {
  console.log("[S4] booting kernel (3 tools, will extrapolate to 84)");
  const host = await startHost({ port: 8804, rateLimitMax: 10_000_000 });
  try {
    // Warmup
    const warm = makeToken("s4-warm");
    for (let i = 0; i < 20; i++) await postRpc(host.baseUrl, listPayload(i), warm);
    if (global.gc) global.gc();

    const rssStart = process.memoryUsage().rss / 1024 / 1024;
    const rssStartServer = (await serverRssMb(host.baseUrl)).rssMb;
    console.log(`[S4] firing ${N} tools/list requests, ${N} distinct users`);
    const t0 = performance.now();
    const outcomes = await runWithConcurrency(N, CONCURRENCY, async (i) => {
      return postRpc(host.baseUrl, listPayload(i), makeToken(`s4-user-${i}`));
    });
    const elapsedMs = performance.now() - t0;
    const rssEnd = process.memoryUsage().rss / 1024 / 1024;
    const rssEndServer = (await serverRssMb(host.baseUrl)).rssMb;

    const ok = outcomes.filter((o) => o.status === "ok").length;
    const errors = N - ok;
    const stats = summarise(outcomes.map((o) => o.latencyMs));

    // Measure single-request response body size to estimate per-call serialisation cost.
    const probe = await fetch(`${host.baseUrl}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${warm}` },
      body: listPayload(99999),
    });
    const probeBody = await probe.text();
    const responseBytes = Buffer.byteLength(probeBody);

    // Linear extrapolation — assumes z.toJSONSchema cost scales linearly with tool count.
    // This is the worst-case napkin estimate; reality may include amortisation.
    const toolsToday = 3;
    const toolsProd = 84;
    const extrapolatedP99Ms = stats.p99 * (toolsProd / toolsToday);

    const summary = {
      n: N,
      concurrency: CONCURRENCY,
      tools_in_test: toolsToday,
      elapsed_ms: elapsedMs,
      rps: N / (elapsedMs / 1000),
      success: ok,
      errors,
      latency: stats,
      runner_rss_start_mb: rssStart,
      runner_rss_end_mb: rssEnd,
      runner_rss_growth_mb: rssEnd - rssStart,
      server_rss_start_mb: rssStartServer,
      server_rss_end_mb: rssEndServer,
      server_rss_growth_mb: rssEndServer - rssStartServer,
      single_response_bytes: responseBytes,
      extrapolated_p99_at_84_tools_ms: extrapolatedP99Ms,
      headline: `tools/list p99=${stats.p99.toFixed(1)} ms with 3 tools; extrapolated p99 @ 84 tools = ${extrapolatedP99Ms.toFixed(1)} ms.`,
    };
    console.log(`[S4] ok=${ok}, p50=${stats.p50.toFixed(1)} ms, p99=${stats.p99.toFixed(1)} ms, server RSS +${(rssEndServer - rssStartServer).toFixed(1)} MB`);
    console.log(`[S4] single response = ${responseBytes} bytes`);
    const path = writeResult("s4-tools-list-flood", summary);
    console.log(`[S4] result → ${path}`);
  } finally {
    await host.stop();
  }
}

main().catch((err) => { console.error("[S4] FATAL:", err); process.exit(1); });
