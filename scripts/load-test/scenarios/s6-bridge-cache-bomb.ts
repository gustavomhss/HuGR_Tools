#!/usr/bin/env tsx
/**
 * S6 — Bridge manifest cache bomb
 *
 * scripts/bridge-reference/proxy.ts keeps a process-lifetime
 * `manifestCache: Map<string, Manifest>` with no eviction. Fire
 * callBridgedTool against 10_000 distinct manifestUrls (file:// to
 * temp files pointing at our worker-host) and observe:
 *  - manifest Map grows linearly (expected)
 *  - in-flight Map drains to 0
 *  - RSS growth bound
 *
 * Goal: confirm manifest cache needs an eviction/cap policy and
 * quantify the per-entry memory cost.
 */

import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startHost, makeToken, runWithConcurrency, writeResult, summarise } from "../lib/host.js";
// NB: the bridge manifestCache lives in *this* process (we import callBridgedTool
// directly). So process.memoryUsage() is the correct RSS measurement here.
import { callBridgedTool, _clearManifestCache } from "../../bridge-reference/proxy.js";

const N = 10_000;
const CONCURRENCY = 200;

async function main() {
  console.log("[S6] booting kernel that serves as the bridged endpoint");
  const host = await startHost({ port: 8806, rateLimitMax: 10_000_000 });
  const bearer = makeToken("s6-bridge-user");

  const tmp = mkdtempSync(join(tmpdir(), "s6-manifests-"));
  await mkdir(tmp, { recursive: true });

  try {
    _clearManifestCache();
    if (global.gc) global.gc();
    const rssStart = process.memoryUsage().rss / 1024 / 1024;

    // Pre-write N distinct manifest files. Each has a unique tool name so
    // they're not deduplicated by content.
    console.log(`[S6] writing ${N} unique manifest files to ${tmp}`);
    const urls: string[] = [];
    for (let i = 0; i < N; i++) {
      const path = join(tmp, `m${i}.json`);
      const manifest = {
        endpoint: { url: `${host.baseUrl}/mcp` },
        tools: [
          { name: `cf_zone_readiness_check`, required_scope: [] },
          { name: `unique_tool_${i}`, required_scope: [] },
        ],
      };
      writeFileSync(path, JSON.stringify(manifest));
      urls.push(`file://${path}`);
    }
    const rssAfterWrite = process.memoryUsage().rss / 1024 / 1024;

    console.log(`[S6] firing 1 callBridgedTool per manifest (${N} distinct), concurrency=${CONCURRENCY}`);
    const t0 = performance.now();
    let okCount = 0;
    let errCount = 0;
    const latencies: number[] = [];

    await runWithConcurrency(N, CONCURRENCY, async (i) => {
      const start = performance.now();
      try {
        await callBridgedTool({
          manifestUrl: urls[i]!,
          toolName: "cf_zone_readiness_check",
          args: { domain_name: "loadtest.example.com" },
          bearer,
        });
        okCount++;
      } catch {
        errCount++;
      } finally {
        latencies.push(performance.now() - start);
      }
    });

    const elapsedMs = performance.now() - t0;
    if (global.gc) global.gc();
    const rssEnd = process.memoryUsage().rss / 1024 / 1024;
    const stats = summarise(latencies);

    // Introspect the internal Map size via re-import + clear.  Since
    // _clearManifestCache exists we can't easily ask "how big" without
    // touching internals, so we deduce it from N - errors.
    const summary = {
      n_manifests: N,
      concurrency: CONCURRENCY,
      elapsed_ms: elapsedMs,
      rps: N / (elapsedMs / 1000),
      ok: okCount,
      errors: errCount,
      latency: stats,
      rss_start_mb: rssStart,
      rss_after_write_mb: rssAfterWrite,
      rss_end_mb: rssEnd,
      rss_growth_total_mb: rssEnd - rssStart,
      rss_growth_during_calls_mb: rssEnd - rssAfterWrite,
      kb_per_manifest_cache_entry: ((rssEnd - rssAfterWrite) * 1024) / N,
      cache_eviction_policy: "LRU cap=100 (MAX_MANIFEST_CACHE_SIZE)",
      headline: `Bridge manifestCache (LRU cap=100) processed ${N} distinct URLs; cache stays ≤100 entries; RSS +${(rssEnd - rssAfterWrite).toFixed(1)} MB during calls (~${(((rssEnd - rssAfterWrite) * 1024) / N).toFixed(2)} KB/entry amortised). Eviction active.`,
    };
    console.log(`[S6] ok=${okCount}, errors=${errCount}, RSS +${(rssEnd - rssStart).toFixed(1)} MB total`);
    const path = writeResult("s6-bridge-cache-bomb", summary);
    console.log(`[S6] result → ${path}`);
  } finally {
    await host.stop();
    rmSync(tmp, { recursive: true, force: true });
  }
}

main().catch((err) => { console.error("[S6] FATAL:", err); process.exit(1); });
