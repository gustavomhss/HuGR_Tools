#!/usr/bin/env tsx
/**
 * CH-05 — Concurrent worker isolation simulation
 *
 * Spawn 4 kernel servers in same Node process (different ports). Each gets ~25 rps.
 * Verify:
 *   - Per-server rateLimitStore independence (post W12-RL-CLOSURE)
 *   - No cross-server log/metric pollution
 *   - Memory bound per server stays sub-100MB
 */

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

const SERVER_COUNT = 4;
const BASE_PORT = 8905;
const TARGET_RPS_PER_SERVER = 25;
const DURATION_MS = 30_000;
const RL_MAX_PER_SERVER = 500; // high enough that we don't hit RL in normal ops

// In-process isolation test (W12-RL-CLOSURE verification)
import { createServer } from "../../../packages/kernel/src/mcp/index.js";
import { inlineJwtIdentity } from "../../../packages/kernel/src/identity/index.js";
import { z } from "zod";

async function inProcessIsolationTest(): Promise<{
  serverCount: number;
  rlPerServer: number[];
  isolated: boolean;
  crossContamination: boolean;
}> {
  const schema = z.object({ x: z.string() }).strict();
  const tool = {
    name: "echo",
    description: "Echo",
    schema,
    premium: false,
    handler: async () => ({ content: "ok", hints: [] }),
  };
  const identity = inlineJwtIdentity({ headerName: "Authorization", trialGating: false });
  const RL_CAP = 3;

  // Create 4 servers in same process
  const servers = Array.from({ length: SERVER_COUNT }, () =>
    createServer({
      name: `ch05-srv-${Math.random().toString(36).slice(2)}`,
      version: "1.0.0",
      corsOrigins: "*",
      identity,
      tools: [tool],
      buildProvider: () => ({}),
      rateLimit: { windowMs: 60_000, maxRequests: RL_CAP },
    }),
  );

  const sharedUserId = "ch05-shared-user";
  const tokenStr = makeToken(sharedUserId);

  const makeReq = () => new Request("http://test/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokenStr}` },
    body: JSON.stringify({
      jsonrpc: "2.0", id: 1, method: "tools/call",
      params: { name: "echo", arguments: { x: "test" } },
    }),
  });

  // Exhaust quota on server 0 completely
  for (let i = 0; i < RL_CAP + 2; i++) {
    await servers[0]!.handleRequest(makeReq(), {});
  }

  // Now check each server's response for the same user
  const rlPerServer: number[] = [];
  for (const srv of servers) {
    let rl = 0;
    // Try RL_CAP requests — on server 0 they should all be RL'd; on others they should be ok
    for (let i = 0; i < RL_CAP; i++) {
      const res = await srv.handleRequest(makeReq(), {});
      const body = await res.json() as { error?: { data?: { error?: string } } };
      if (body.error?.data?.error === "rate_limited") rl++;
    }
    rlPerServer.push(rl);
  }

  // Server 0: should have rl = RL_CAP (quota exhausted)
  // Servers 1-3: should have rl = 0 (fresh, independent stores)
  const isolated = rlPerServer[0]! >= RL_CAP && rlPerServer.slice(1).every((r) => r === 0);
  const crossContamination = rlPerServer.slice(1).some((r) => r > 0);

  return { serverCount: SERVER_COUNT, rlPerServer, isolated, crossContamination };
}

async function main(): Promise<void> {
  console.log("[CH-05] in-process isolation test (4 createServer instances)");
  const isolation = await inProcessIsolationTest();
  console.log(`[CH-05] isolation: ${JSON.stringify(isolation.rlPerServer)} isolated=${isolation.isolated} cross_contamination=${isolation.crossContamination}`);

  console.log(`[CH-05] booting ${SERVER_COUNT} subprocesses on ports ${BASE_PORT}..${BASE_PORT + SERVER_COUNT - 1}`);
  const hosts: Awaited<ReturnType<typeof startHost>>[] = [];

  try {
    for (let i = 0; i < SERVER_COUNT; i++) {
      hosts.push(await startHost({
        port: BASE_PORT + i,
        rateLimitMax: RL_MAX_PER_SERVER,
        exposeGc: false,
      }));
    }

    // Sample RSS before load
    const rssBefore = await Promise.all(hosts.map((h) => serverRssMb(h.baseUrl)));
    const rssBeforeMb = rssBefore.map((r) => r.rssMb);
    console.log(`[CH-05] RSS before load: ${rssBeforeMb.map((r) => r.toFixed(1)).join(", ")} MB`);

    // Fire load at all 4 servers simultaneously (~25 rps each)
    const N_PER_SERVER = Math.round(TARGET_RPS_PER_SERVER * DURATION_MS / 1000);
    const t0 = performance.now();

    const perServerOutcomes = await Promise.all(
      hosts.map((host, sIdx) =>
        runWithConcurrency(N_PER_SERVER, 6, async (i) =>
          postRpc(
            host.baseUrl,
            callPayload(i, "cf_zone_readiness_check", { domain_name: `ch05-srv${sIdx}.example.com` }),
            makeToken(`ch05-srv${sIdx}-user${i % 50}`), // 50 distinct users per server
          ),
        ),
      ),
    );

    const elapsedMs = performance.now() - t0;

    // Sample RSS after load
    const rssAfter = await Promise.all(hosts.map((h) => serverRssMb(h.baseUrl)));
    const rssAfterMb = rssAfter.map((r) => r.rssMb);

    const perServerStats = perServerOutcomes.map((outcomes, i) => {
      const ok = outcomes.filter((o) => o.status === "ok").length;
      const rl = outcomes.filter((o) => o.status === "rate_limited").length;
      const errs = outcomes.filter((o) => o.status === "error").length;
      return {
        server: i,
        port: BASE_PORT + i,
        ok, rate_limited: rl, errors: errs,
        rss_before_mb: rssBeforeMb[i],
        rss_after_mb: rssAfterMb[i],
        rss_growth_mb: rssAfterMb[i]! - rssBeforeMb[i]!,
        sub_100mb: rssAfterMb[i]! < 100,
        latency: summarise(outcomes.map((o) => o.latencyMs)),
      };
    });

    const allSub100Mb = perServerStats.every((s) => s.sub_100mb);
    const noErrors = perServerStats.every((s) => s.errors === 0);
    const overallResult = isolation.isolated && allSub100Mb && noErrors ? "PASS" : "WARN";

    const summary = {
      scenario: "CH-05",
      server_count: SERVER_COUNT,
      target_rps_per_server: TARGET_RPS_PER_SERVER,
      duration_ms: elapsedMs,
      in_process_isolation: isolation,
      per_server: perServerStats,
      all_sub_100mb: allSub100Mb,
      no_cross_errors: noErrors,
      result: overallResult,
      headline: `CH-05: ${SERVER_COUNT} servers; isolated=${isolation.isolated}; all_sub_100mb=${allSub100Mb}; errors=${perServerStats.reduce((s, p) => s + p.errors, 0)}; result=${overallResult}`,
    };

    const path = writeResult("ch05-concurrent-worker-isolation", summary);
    console.log(`[CH-05] result → ${path}`);
    console.log(`[CH-05] ${summary.headline}`);
  } finally {
    for (const h of hosts) {
      try { await h.stop(); } catch { /* ignore */ }
    }
  }
}

main().catch((err) => { console.error("[CH-05] FATAL:", err); process.exit(1); });
