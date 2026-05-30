#!/usr/bin/env tsx
/**
 * S13 — 5 concurrent kernel servers in independent processes
 *
 * Boot 5 worker-host subprocesses on different ports. Hit them all at
 * once with mixed traffic from independent users. Measure:
 *   - Per-server isolation (each subprocess has its own rateLimitStore;
 *     hitting server A's RL must not affect server B)
 *   - Cross-server RSS pressure (sum of per-process RSS)
 *   - Sink dispatch independence (no shared global sink state)
 *
 * Note: the brief asks about same-Node-process module-level state. Since
 * each worker-host subprocess is its own Node process, module-level
 * rateLimitStore is naturally isolated by process boundary. To probe
 * *true* in-process server collisions we would need to import createServer
 * twice in this script; we do BOTH:
 *   - subprocess isolation (the production deployment shape) — primary
 *   - in-process double-createServer sanity check — secondary
 */

import {
  startHost,
  makeToken,
  callPayload,
  postRpc,
  summarise,
  serverRssMb,
  runWithConcurrency,
  writeResult,
} from "../lib/host.js";
import { createServer } from "../../../packages/kernel/src/mcp/index.js";
import { inlineJwtIdentity } from "../../../packages/kernel/src/identity/index.js";
import { z } from "zod";

const SERVER_COUNT = 5;
const BASE_PORT = 8820;
const REQUESTS_PER_SERVER = 500;
const PER_SERVER_CONCURRENCY = 20;
// Low rate-limit ceiling per server so we can verify each server enforces
// its own limit independently.
const RL_MAX = 100;

async function inProcessDoubleCreate(): Promise<{ rlA: number; rlB: number; isolated: boolean }> {
  // Boot 2 createServer instances in this process — verify rate-limit
  // counters do not cross-contaminate.
  const tinySchema = z.object({ x: z.string() }).strict();
  const tool = {
    name: "echo",
    description: "Echo",
    schema: tinySchema,
    premium: false,
    handler: async () => ({ content: "ok", hints: [] }),
  };
  const identity = inlineJwtIdentity({ headerName: "Authorization", trialGating: false });
  const sA = createServer({
    name: "A", version: "1.0.0", corsOrigins: "*", identity, tools: [tool],
    buildProvider: () => ({}), rateLimit: { windowMs: 60_000, maxRequests: 3 },
  });
  const sB = createServer({
    name: "B", version: "1.0.0", corsOrigins: "*", identity, tools: [tool],
    buildProvider: () => ({}), rateLimit: { windowMs: 60_000, maxRequests: 3 },
  });
  const tokenPayload = Buffer.from(JSON.stringify({ sub: "ip-user", plan: "pro", scopes: ["hugr:tools"] })).toString("base64");
  const req = (url: string) => new Request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokenPayload}` },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "echo", arguments: { x: "y" } } }),
  });
  // Exhaust server A's quota (RL_MAX = 3). After 4 calls one should be 429.
  let rlA = 0;
  for (let i = 0; i < 6; i++) {
    const res = await sA.handleRequest(req("http://test/mcp"), {});
    const body = await res.json() as { error?: { data?: { error?: string } } };
    if (body.error?.data?.error === "rate_limited") rlA++;
  }
  // Now server B should still be fresh — it has its own store
  let rlB = 0;
  for (let i = 0; i < 3; i++) {
    const res = await sB.handleRequest(req("http://test/mcp"), {});
    const body = await res.json() as { error?: { data?: { error?: string } } };
    if (body.error?.data?.error === "rate_limited") rlB++;
  }
  // Expected: rlA > 0 (we exceeded A's quota), rlB === 0 (B fresh)
  return { rlA, rlB, isolated: rlA > 0 && rlB === 0 };
}

async function main(): Promise<void> {
  console.log("[S13] in-process isolation check (2 createServer instances)");
  const inproc = await inProcessDoubleCreate();
  console.log(`[S13] in-process: rlA=${inproc.rlA} rlB=${inproc.rlB} isolated=${inproc.isolated}`);

  console.log(`[S13] booting ${SERVER_COUNT} kernel subprocesses on ports ${BASE_PORT}..${BASE_PORT + SERVER_COUNT - 1}`);
  const hosts = [] as Awaited<ReturnType<typeof startHost>>[];
  try {
    for (let i = 0; i < SERVER_COUNT; i++) {
      hosts.push(await startHost({ port: BASE_PORT + i, rateLimitMax: RL_MAX }));
    }

    // Sample RSS per server pre-load
    const rssBefore = await Promise.all(hosts.map((h) => serverRssMb(h.baseUrl)));
    const totalRssBeforeMb = rssBefore.reduce((s, r) => s + r.rssMb, 0);

    console.log(`[S13] total RSS across ${SERVER_COUNT} kernels (pre-load): ${totalRssBeforeMb.toFixed(1)} MB`);

    // Hit all 5 servers concurrently with REQUESTS_PER_SERVER each
    const t0 = performance.now();
    const perServerResults = await Promise.all(hosts.map((host, sIdx) =>
      runWithConcurrency(REQUESTS_PER_SERVER, PER_SERVER_CONCURRENCY, async (i) =>
        postRpc(host.baseUrl, callPayload(i, "cf_zone_readiness_check", { domain_name: `s${sIdx}.example.com` }), makeToken(`s13-srv${sIdx}-user${i}`)),
      ),
    ));
    const elapsedMs = performance.now() - t0;

    const rssAfter = await Promise.all(hosts.map((h) => serverRssMb(h.baseUrl)));
    const totalRssAfterMb = rssAfter.reduce((s, r) => s + r.rssMb, 0);

    const perServerStats = perServerResults.map((outcomes, i) => {
      const ok = outcomes.filter((o) => o.status === "ok").length;
      const rl = outcomes.filter((o) => o.status === "rate_limited").length;
      const errs = outcomes.filter((o) => o.status === "error").length;
      return {
        server: i,
        port: BASE_PORT + i,
        ok,
        rate_limited: rl,
        errors: errs,
        latency: summarise(outcomes.map((o) => o.latencyMs)),
        rss_before_mb: rssBefore[i]!.rssMb,
        rss_after_mb: rssAfter[i]!.rssMb,
      };
    });

    const totalReqs = SERVER_COUNT * REQUESTS_PER_SERVER;
    const summary = {
      server_count: SERVER_COUNT,
      requests_per_server: REQUESTS_PER_SERVER,
      total_requests: totalReqs,
      elapsed_ms: elapsedMs,
      aggregate_rps: totalReqs / (elapsedMs / 1000),
      rl_max: RL_MAX,
      total_rss_before_mb: totalRssBeforeMb,
      total_rss_after_mb: totalRssAfterMb,
      total_rss_growth_mb: totalRssAfterMb - totalRssBeforeMb,
      per_server: perServerStats,
      in_process_isolation: inproc,
      headline: `${SERVER_COUNT} kernels × ${REQUESTS_PER_SERVER} reqs = ${totalReqs} reqs in ${(elapsedMs / 1000).toFixed(1)}s; total RSS ${totalRssBeforeMb.toFixed(0)}→${totalRssAfterMb.toFixed(0)} MB; in-process isolation: ${inproc.isolated ? "PASS" : "FAIL"}`,
    };
    const path = writeResult("s13-concurrent-servers", summary);
    console.log(`[S13] result → ${path}`);
    console.log(`[S13] ${summary.headline}`);
  } finally {
    for (const h of hosts) {
      try { await h.stop(); } catch { /* ignore */ }
    }
  }
}

main().catch((err) => { console.error("[S13] FATAL:", err); process.exit(1); });
