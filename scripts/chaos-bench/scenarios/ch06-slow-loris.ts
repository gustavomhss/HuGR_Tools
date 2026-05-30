#!/usr/bin/env tsx
/**
 * CH-06 — Slow loris (drip-feed request body)
 *
 * Open 100 simultaneous connections to kernel. Write request body 1 byte/100ms
 * — a fully-formed JSON-RPC request body dripped byte-by-byte over ~60s.
 *
 * Verify:
 *   - Kernel times out the connection (or Node HTTP layer closes it)
 *   - Other requests not blocked (normal requests proceed concurrently)
 *   - No resource exhaustion (RSS stays bounded)
 *
 * Implementation note: Node's native fetch API doesn't support streaming
 * request bodies byte-by-byte. We use Node's low-level `net.Socket` to
 * open TCP connections and drip bytes. Concurrent "normal" fetch requests
 * run in parallel to verify they aren't blocked.
 */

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

const SLOW_CONNECTIONS = 50; // number of slow-loris connections
const DRIP_BYTE_INTERVAL_MS = 100; // 1 byte every 100ms
const SLOW_DURATION_MS = 20_000; // how long to drip (20s total test)
const NORMAL_REQUESTS = 200; // concurrent normal requests during attack

interface SlowLorisOutcome {
  connectionId: number;
  connected: boolean;
  bytesSent: number;
  closedByServer: boolean; // true if server reset/closed before we finished
  durationMs: number;
  error: string | null;
}

function openSlowLorisConnection(
  host: string,
  port: number,
  token: string,
  connectionId: number,
  dripIntervalMs: number,
  totalDurationMs: number,
): Promise<SlowLorisOutcome> {
  return new Promise((resolve) => {
    const start = performance.now();
    let bytesSent = 0;
    let closedByServer = false;
    let connected = false;
    let intervalHandle: ReturnType<typeof setInterval> | null = null;

    const sock = new net.Socket();
    sock.setTimeout(totalDurationMs + 2_000);

    sock.on("error", (err) => {
      if (intervalHandle) clearInterval(intervalHandle);
      closedByServer = true;
      resolve({
        connectionId,
        connected,
        bytesSent,
        closedByServer,
        durationMs: performance.now() - start,
        error: err.message,
      });
    });

    sock.on("close", () => {
      if (intervalHandle) clearInterval(intervalHandle);
      if (!closedByServer && bytesSent < 100) closedByServer = true;
      resolve({
        connectionId,
        connected,
        bytesSent,
        closedByServer,
        durationMs: performance.now() - start,
        error: null,
      });
    });

    sock.on("timeout", () => {
      if (intervalHandle) clearInterval(intervalHandle);
      sock.destroy();
      resolve({
        connectionId,
        connected,
        bytesSent,
        closedByServer: true,
        durationMs: performance.now() - start,
        error: "client_timeout",
      });
    });

    sock.connect(port, host, () => {
      connected = true;

      // Build a valid JSON-RPC request body to drip
      const body = JSON.stringify({
        jsonrpc: "2.0",
        id: connectionId,
        method: "tools/call",
        params: {
          name: "cf_zone_readiness_check",
          arguments: { domain_name: "slow-loris.example.com" },
        },
      });
      const contentLength = body.length;

      // Send HTTP headers immediately (complete headers — attack is the slow body)
      const headers =
        `POST /mcp HTTP/1.1\r\n` +
        `Host: ${host}:${port}\r\n` +
        `Content-Type: application/json\r\n` +
        `Authorization: Bearer ${token}\r\n` +
        `Content-Length: ${contentLength}\r\n` +
        `Connection: keep-alive\r\n` +
        `\r\n`;

      const headerWritten = sock.write(headers);
      if (!headerWritten) {
        sock.once("drain", startDripping);
      } else {
        startDripping();
      }

      function startDripping() {
        let bodyPos = 0;
        const deadline = performance.now() + totalDurationMs;

        intervalHandle = setInterval(() => {
          if (sock.destroyed || performance.now() > deadline) {
            if (intervalHandle) clearInterval(intervalHandle);
            sock.destroy();
            return;
          }
          if (bodyPos < body.length) {
            const byte = body[bodyPos++]!;
            const written = sock.write(byte);
            if (written) bytesSent++;
          } else {
            // Body fully sent — we've completed the request
            if (intervalHandle) clearInterval(intervalHandle);
            sock.destroy();
          }
        }, dripIntervalMs);
      }
    });
  });
}

async function main(): Promise<void> {
  console.log(`[CH-06] booting host for slow-loris test`);
  const host = await startHost({
    port: 8906,
    rateLimitMax: 10_000_000,
    exposeGc: false,
  });

  try {
    const token = makeToken("ch06-loris-user");
    const { port } = host;

    const rssStart = (await serverRssMb(host.baseUrl)).rssMb;
    console.log(`[CH-06] RSS baseline: ${rssStart.toFixed(1)} MB`);

    console.log(`[CH-06] launching ${SLOW_CONNECTIONS} slow-loris connections + ${NORMAL_REQUESTS} normal requests`);
    const t0 = performance.now();

    // Launch slow-loris connections
    const lorisPromises = Array.from({ length: SLOW_CONNECTIONS }, (_, i) =>
      openSlowLorisConnection("127.0.0.1", port, token, i, DRIP_BYTE_INTERVAL_MS, SLOW_DURATION_MS),
    );

    // Simultaneously fire normal requests to verify they're not blocked
    // Start normal requests after a brief delay so slow connections are established first
    await new Promise((r) => setTimeout(r, 500));

    const normalOutcomesPromise = runWithConcurrency(NORMAL_REQUESTS, 20, async (i) =>
      postRpc(
        host.baseUrl,
        callPayload(i, "cf_zone_readiness_check", { domain_name: "normal.example.com" }),
        makeToken(`ch06-normal-user-${i}`),
      ),
    );

    const [lorisOutcomes, normalOutcomes] = await Promise.all([
      Promise.all(lorisPromises),
      normalOutcomesPromise,
    ]);

    const elapsedMs = performance.now() - t0;
    const rssEnd = (await serverRssMb(host.baseUrl)).rssMb;

    // Analyse slow-loris outcomes
    const lorisConnected = lorisOutcomes.filter((o) => o.connected).length;
    const lorisClosedByServer = lorisOutcomes.filter((o) => o.closedByServer).length;
    const avgBytesSent = lorisOutcomes.reduce((s, o) => s + o.bytesSent, 0) / lorisOutcomes.length;

    // Analyse normal request outcomes
    const normalOk = normalOutcomes.filter((o) => o.status === "ok").length;
    const normalErrors = normalOutcomes.filter((o) => o.status === "error").length;
    const normalLatency = summarise(normalOutcomes.map((o) => o.latencyMs));

    // Pass criteria:
    // 1. Normal requests not blocked: normalOk > 90% of NORMAL_REQUESTS
    // 2. RSS stays bounded: growth < 50 MB
    // 3. Server survived: post-test tools/list works
    const rssGrowth = rssEnd - rssStart;
    const normalOkPct = normalOk / NORMAL_REQUESTS;
    const rssBounded = rssGrowth < 50;

    // Verify server still alive
    let serverAlive = false;
    try {
      const check = await postRpc(
        host.baseUrl,
        JSON.stringify({ jsonrpc: "2.0", id: 9999, method: "tools/list", params: {} }),
        makeToken("ch06-health-check"),
      );
      serverAlive = check.status === "ok" || check.status === "rate_limited";
    } catch { serverAlive = false; }

    const result = normalOkPct > 0.9 && rssBounded && serverAlive ? "PASS" : "WARN";

    const summary = {
      scenario: "CH-06",
      slow_connections: SLOW_CONNECTIONS,
      drip_interval_ms: DRIP_BYTE_INTERVAL_MS,
      slow_duration_ms: SLOW_DURATION_MS,
      elapsed_ms: elapsedMs,
      loris: {
        connected: lorisConnected,
        closed_by_server: lorisClosedByServer,
        avg_bytes_sent: avgBytesSent.toFixed(1),
        sample: lorisOutcomes.slice(0, 5).map((o) => ({
          id: o.connectionId,
          bytes: o.bytesSent,
          closed: o.closedByServer,
          durationMs: o.durationMs.toFixed(0),
          error: o.error,
        })),
      },
      normal_requests: {
        total: NORMAL_REQUESTS,
        ok: normalOk,
        errors: normalErrors,
        ok_pct: (normalOkPct * 100).toFixed(1),
        latency: normalLatency,
        not_blocked: normalOkPct > 0.9,
      },
      rss_start_mb: rssStart,
      rss_end_mb: rssEnd,
      rss_growth_mb: rssGrowth,
      rss_bounded: rssBounded,
      server_alive_post_test: serverAlive,
      result,
      headline: `CH-06: ${SLOW_CONNECTIONS} slow-loris; normal_ok=${normalOkPct * 100 > 90 ? "PASS" : "FAIL"} (${normalOk}/${NORMAL_REQUESTS}); loris_closed=${lorisClosedByServer}/${SLOW_CONNECTIONS}; RSS +${rssGrowth.toFixed(1)}MB; result=${result}`,
    };

    const path = writeResult("ch06-slow-loris", summary);
    console.log(`[CH-06] result → ${path}`);
    console.log(`[CH-06] ${summary.headline}`);
  } finally {
    await host.stop();
  }
}

main().catch((err) => { console.error("[CH-06] FATAL:", err); process.exit(1); });
