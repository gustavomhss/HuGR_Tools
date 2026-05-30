#!/usr/bin/env tsx
/**
 * S16 — DOS / abusive client variety
 *
 * Fire 4 abusive request patterns interleaved at high concurrency:
 *   - Header bomb: 100+ headers @ 8 KB each
 *   - Body bomb: 5 MB JSON body
 *   - 4xx flood: invalid auth burst
 *   - Garbage payloads: binary data instead of JSON
 *
 * Goal: production resilience — kernel must NOT crash, must NOT leak,
 * latency must stay bounded. Measure response code distribution.
 *
 * Note: we use raw fetch() (not postRpc helper) because postRpc assumes
 * valid JSON responses. Garbage requests may return non-JSON errors.
 */

import { startHost, makeToken, serverRssMb, runWithConcurrency, writeResult, summarise } from "../lib/host.js";

const REQUESTS_PER_PATTERN = 200; // 4 × 200 = 800 abusive reqs total
const CONCURRENCY = 40;

type Pattern = "header_bomb" | "body_bomb" | "auth_flood" | "garbage_payload";

interface RawOutcome {
  latencyMs: number;
  httpStatus: number;
  pattern: Pattern;
  fetchFailed: boolean;
}

async function fireHeaderBomb(baseUrl: string, token: string): Promise<RawOutcome> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${token}`,
  };
  // 100 extra headers @ 8 KB each (note: Node fetch may reject >8 KB single header)
  for (let i = 0; i < 100; i++) {
    headers[`x-bomb-${i}`] = "A".repeat(4_096); // 4 KB each — Node fetch typically caps at 8 KB
  }
  const t0 = performance.now();
  try {
    const res = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    await res.text();
    return { latencyMs: performance.now() - t0, httpStatus: res.status, pattern: "header_bomb", fetchFailed: false };
  } catch {
    return { latencyMs: performance.now() - t0, httpStatus: 0, pattern: "header_bomb", fetchFailed: true };
  }
}

async function fireBodyBomb(baseUrl: string, token: string): Promise<RawOutcome> {
  // 5 MB JSON body — valid JSON, just enormous
  const blob = "a".repeat(5 * 1024 * 1024);
  const body = JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: "cf_zone_readiness_check", arguments: { domain_name: blob } },
  });
  const t0 = performance.now();
  try {
    const res = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body,
    });
    await res.text();
    return { latencyMs: performance.now() - t0, httpStatus: res.status, pattern: "body_bomb", fetchFailed: false };
  } catch {
    return { latencyMs: performance.now() - t0, httpStatus: 0, pattern: "body_bomb", fetchFailed: true };
  }
}

async function fireAuthFlood(baseUrl: string): Promise<RawOutcome> {
  const t0 = performance.now();
  try {
    const res = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer not-a-real-token" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    await res.text();
    return { latencyMs: performance.now() - t0, httpStatus: res.status, pattern: "auth_flood", fetchFailed: false };
  } catch {
    return { latencyMs: performance.now() - t0, httpStatus: 0, pattern: "auth_flood", fetchFailed: true };
  }
}

async function fireGarbagePayload(baseUrl: string, token: string): Promise<RawOutcome> {
  // Binary garbage instead of JSON
  const t0 = performance.now();
  const bin = new Uint8Array(1024);
  for (let i = 0; i < bin.length; i++) bin[i] = (i * 31 + 7) & 0xff;
  try {
    const res = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: bin,
    });
    await res.text();
    return { latencyMs: performance.now() - t0, httpStatus: res.status, pattern: "garbage_payload", fetchFailed: false };
  } catch {
    return { latencyMs: performance.now() - t0, httpStatus: 0, pattern: "garbage_payload", fetchFailed: true };
  }
}

async function main(): Promise<void> {
  console.log("[S16] booting host for DOS variety");
  const host = await startHost({ port: 8816, rateLimitMax: 10_000_000 });
  try {
    const token = makeToken("s16-good-user");
    const rssBefore = (await serverRssMb(host.baseUrl)).rssMb;

    // Build interleaved task list
    const patterns: Pattern[] = ["header_bomb", "body_bomb", "auth_flood", "garbage_payload"];
    const tasks: Pattern[] = [];
    for (let i = 0; i < REQUESTS_PER_PATTERN; i++) {
      for (const p of patterns) tasks.push(p);
    }

    const t0 = performance.now();
    const outcomes = await runWithConcurrency(tasks.length, CONCURRENCY, async (i) => {
      const p = tasks[i]!;
      if (p === "header_bomb") return fireHeaderBomb(host.baseUrl, token);
      if (p === "body_bomb") return fireBodyBomb(host.baseUrl, token);
      if (p === "auth_flood") return fireAuthFlood(host.baseUrl);
      return fireGarbagePayload(host.baseUrl, token);
    });
    const elapsedMs = performance.now() - t0;
    const rssAfter = (await serverRssMb(host.baseUrl)).rssMb;

    // Per-pattern bucketise
    const perPattern: Record<Pattern, { count: number; latencies: number[]; statusCounts: Record<string, number>; fetchFails: number }> = {
      header_bomb: { count: 0, latencies: [], statusCounts: {}, fetchFails: 0 },
      body_bomb: { count: 0, latencies: [], statusCounts: {}, fetchFails: 0 },
      auth_flood: { count: 0, latencies: [], statusCounts: {}, fetchFails: 0 },
      garbage_payload: { count: 0, latencies: [], statusCounts: {}, fetchFails: 0 },
    };
    for (const o of outcomes) {
      const b = perPattern[o.pattern];
      b.count++;
      b.latencies.push(o.latencyMs);
      if (o.fetchFailed) b.fetchFails++;
      const k = String(o.httpStatus);
      b.statusCounts[k] = (b.statusCounts[k] ?? 0) + 1;
    }

    // Survival check: send a normal request after the storm
    const probe = await fetch(`${host.baseUrl}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 999, method: "tools/list", params: {} }),
    });
    const kernelAlive = probe.status === 200;

    const summary = {
      requests_per_pattern: REQUESTS_PER_PATTERN,
      total_requests: tasks.length,
      elapsed_ms: elapsedMs,
      kernel_alive_post_storm: kernelAlive,
      rss_before_mb: rssBefore,
      rss_after_mb: rssAfter,
      rss_growth_mb: rssAfter - rssBefore,
      per_pattern: Object.entries(perPattern).map(([pattern, b]) => ({
        pattern,
        count: b.count,
        fetch_failed: b.fetchFails,
        status_counts: b.statusCounts,
        latency: summarise(b.latencies),
      })),
      headline: `${tasks.length} abusive reqs; kernel alive: ${kernelAlive ? "PASS" : "FAIL"}; RSS ${rssBefore.toFixed(1)}→${rssAfter.toFixed(1)} MB`,
    };
    const path = writeResult("s16-dos-variety", summary);
    console.log(`[S16] result → ${path}`);
    console.log(`[S16] ${summary.headline}`);
  } finally {
    await host.stop();
  }
}

main().catch((err) => { console.error("[S16] FATAL:", err); process.exit(1); });
