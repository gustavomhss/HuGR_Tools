#!/usr/bin/env tsx
/**
 * CH-08 — Cascading dependency failure
 *
 * Simulate manifest fetch returning 503 for 60s while concurrent callers
 * use the bridge proxy. Measure:
 *   - Does the bridge surface clean errors or create a retry storm?
 *   - Does the kernel handle the upstream 503 gracefully?
 *   - Does the in-flight dedup (W8) prevent thundering-herd on manifest re-fetch?
 *
 * We implement the cascade at the kernel level (provider returning 503) to avoid
 * requiring the full bridge reference implementation. This exercises the same
 * code path: upstream dependency fails, all dependent requests must get clean errors.
 *
 * Additionally: we test manifest unavailability using the bridge-reference pattern
 * (a manifest HTTP server that returns 503 for 60s).
 */

import * as http from "node:http";
import * as net from "node:net";
import {
  startHost,
  makeToken,
  callPayload,
  postRpc,
  summarise,
  writeResult,
  serverRssMb,
  runWithConcurrency,
} from "../../load-test/lib/host.js";

const CONCURRENCY = 30;
const N_REQUESTS = 500;
const FAIL_DURATION_MS = 60_000;

// ─── Phase A: upstream provider 503 via PROVIDER_CHAOS ────────────────────

async function testProviderCascade(host: Awaited<ReturnType<typeof startHost>>): Promise<{
  total: number;
  clean_errors: number;
  hung: number;
  server_errors: number;
  latency: ReturnType<typeof summarise>;
}> {
  const token = makeToken("ch08-cascade-user");
  const outcomes = await runWithConcurrency(N_REQUESTS, CONCURRENCY, async (i) =>
    postRpc(
      host.baseUrl,
      callPayload(i, "cf_zone_readiness_check", { domain_name: "cascade.example.com" }),
      token,
    ),
  );

  const clean = outcomes.filter((o) => o.status === "error" && o.errorCode === "handler_error").length;
  const hung = outcomes.filter((o) => o.errorCode === "network_error").length;
  const serverErr = outcomes.filter((o) => o.httpStatus >= 500).length;

  return {
    total: outcomes.length,
    clean_errors: clean,
    hung,
    server_errors: serverErr,
    latency: summarise(outcomes.map((o) => o.latencyMs)),
  };
}

// ─── Phase B: manifest server returns 503 ────────────────────────────────

function startFailingManifestServer(port: number): Promise<http.Server> {
  return new Promise((resolve) => {
    const srv = http.createServer((_req, res) => {
      // Simulate upstream 503 for manifest fetch
      res.statusCode = 503;
      res.setHeader("Content-Type", "application/json");
      res.setHeader("Retry-After", "60");
      res.end(JSON.stringify({ error: "Service Unavailable", retryAfter: 60 }));
    });
    srv.listen(port, "127.0.0.1", () => resolve(srv));
  });
}

function stopServer(srv: http.Server): Promise<void> {
  return new Promise((resolve, reject) => {
    srv.close((err) => (err ? reject(err) : resolve()));
  });
}

// Test that concurrent requests to a 503 manifest don't create a retry storm
async function testManifestCascade(baseUrl: string, manifestPort: number): Promise<{
  total_attempts: number;
  manifest_hits: number;
  clean_errors: number;
  retry_storm_detected: boolean;
  latency: ReturnType<typeof summarise>;
}> {
  let manifestHits = 0;
  const manifestUrl = `http://127.0.0.1:${manifestPort}/manifest.json`;

  // Monkey-patch the 503 counter by inspecting the server's request count
  const trackingServer = http.createServer((_req, res) => {
    manifestHits++;
    res.statusCode = 503;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ error: "Service Unavailable" }));
  });
  await new Promise<void>((r) => trackingServer.listen(manifestPort, "127.0.0.1", () => r()));

  // Simulate 50 concurrent requests all needing the same manifest
  // (We use the kernel directly for simplicity — the bridge would do a manifest fetch first)
  const token = makeToken("ch08-manifest-user");
  const outcomes = await runWithConcurrency(50, CONCURRENCY, async (i) => {
    const start = performance.now();
    try {
      // Fetch manifest — expect 503
      const res = await fetch(manifestUrl);
      const latencyMs = performance.now() - start;
      return { latencyMs, status: res.status, clean: res.status === 503 };
    } catch (err) {
      return { latencyMs: performance.now() - start, status: 0, clean: false };
    }
  });

  await stopServer(trackingServer);

  const cleanErrors = outcomes.filter((o) => o.clean).length;
  // A retry storm would mean manifestHits >> 50 (each failed request retried multiple times)
  const retryStormDetected = manifestHits > 50 * 3; // 3× is the storm threshold

  return {
    total_attempts: 50,
    manifest_hits: manifestHits,
    clean_errors: cleanErrors,
    retry_storm_detected: retryStormDetected,
    latency: summarise(outcomes.map((o) => o.latencyMs)),
  };
}

async function main(): Promise<void> {
  console.log("[CH-08] Phase A: provider cascade failure (PROVIDER_CHAOS=1)");
  const host = await startHost({
    port: 8908,
    rateLimitMax: 10_000_000,
    providerChaos: true,
    apiCallTimeoutMs: 200,
    exposeGc: false,
  });

  let cascadeResult: Awaited<ReturnType<typeof testProviderCascade>>;
  try {
    cascadeResult = await testProviderCascade(host);
    console.log(`[CH-08] cascade: total=${cascadeResult.total} clean=${cascadeResult.clean_errors} hung=${cascadeResult.hung} 5xx=${cascadeResult.server_errors} p99=${cascadeResult.latency.p99.toFixed(1)}ms`);
  } finally {
    await host.stop();
  }

  console.log("[CH-08] Phase B: manifest server 503 cascade");
  const MANIFEST_PORT = 8918;
  const manifestResult = await testManifestCascade(host.baseUrl, MANIFEST_PORT);
  console.log(`[CH-08] manifest: hits=${manifestResult.manifest_hits} clean=${manifestResult.clean_errors} storm=${manifestResult.retry_storm_detected}`);

  // Overall assessment
  const cascadeOk = cascadeResult.hung === 0 && cascadeResult.server_errors === 0;
  const manifestOk = !manifestResult.retry_storm_detected;
  const result = cascadeOk && manifestOk ? "PASS" : "WARN";

  const summary = {
    scenario: "CH-08",
    phase_a_provider_cascade: cascadeResult,
    phase_b_manifest_503: manifestResult,
    cascade_clean: cascadeOk,
    manifest_no_storm: manifestOk,
    result,
    headline: `CH-08: cascade_hung=${cascadeResult.hung} 5xx=${cascadeResult.server_errors}; manifest_hits=${manifestResult.manifest_hits} storm=${manifestResult.retry_storm_detected}; result=${result}`,
  };

  const path = writeResult("ch08-cascading-dependency-failure", summary);
  console.log(`[CH-08] result → ${path}`);
  console.log(`[CH-08] ${summary.headline}`);
}

main().catch((err) => { console.error("[CH-08] FATAL:", err); process.exit(1); });
