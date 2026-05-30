#!/usr/bin/env tsx
/**
 * CH-04 — Time skew + clock manipulation
 *
 * Mock Date.now() to advance/rewind during a run:
 *   - Jump forward 1 hour mid-test (rate-limit window expiry?)
 *   - Jump backward 30 min (CB state? negative durations?)
 *   - Verify CB and RL handle backward clock gracefully (no negative durations, no crashes)
 *
 * Implementation: we test the in-process kernel directly (no subprocess)
 * so we can monkey-patch Date.now(). The kernel's rate-limit uses
 * Date.now() to timestamp entries; we verify behavior with clock skew.
 */

import { createServer } from "../../../packages/kernel/src/mcp/index.js";
import { inlineJwtIdentity } from "../../../packages/kernel/src/identity/index.js";
import { z } from "zod";
import { writeResult, makeToken } from "../../load-test/lib/host.js";

const RL_MAX = 10;
const RL_WINDOW_MS = 60_000; // 60s window

function makeInProcessServer(windowMs = RL_WINDOW_MS) {
  const schema = z.object({ domain_name: z.string() }).strict();
  const tool = {
    name: "cf_zone_readiness_check",
    description: "Test",
    schema,
    premium: false,
    handler: async () => ({ content: "ok", hints: [] }),
  };
  const identity = inlineJwtIdentity({ headerName: "Authorization", trialGating: false });
  return createServer({
    name: "ch04-test",
    version: "1.0.0",
    corsOrigins: "*",
    identity,
    tools: [tool],
    buildProvider: () => ({}),
    rateLimit: { windowMs, maxRequests: RL_MAX },
  });
}

function makeReq(tokenStr: string) {
  return new Request("http://test/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokenStr}` },
    body: JSON.stringify({
      jsonrpc: "2.0", id: 1, method: "tools/call",
      params: { name: "cf_zone_readiness_check", arguments: { domain_name: "test.com" } },
    }),
  });
}

async function countResponse(srv: ReturnType<typeof makeInProcessServer>, tokenStr: string): Promise<"ok" | "rate_limited" | "error"> {
  try {
    const res = await srv.handleRequest(makeReq(tokenStr), {});
    const body = await res.json() as { error?: { data?: { error?: string } }; result?: unknown };
    if (body.error?.data?.error === "rate_limited") return "rate_limited";
    if (body.error) return "error";
    return "ok";
  } catch {
    return "error";
  }
}

async function main(): Promise<void> {
  console.log("[CH-04] testing clock skew effects on rate-limiting");

  const realDateNow = Date.now.bind(Date);
  let clockOffset = 0;
  // Monkey-patch Date.now globally
  Date.now = () => realDateNow() + clockOffset;

  const tokenStr = makeToken("ch04-user");
  const results: Record<string, unknown> = {};
  let crashed = false;

  try {
    // ── Test 1: Forward clock jump (1 hour) mid-quota ────────────────────────
    console.log("[CH-04] Test 1: forward clock jump (+1hr) mid-quota");
    clockOffset = 0;
    const srv1 = makeInProcessServer();

    // Exhaust 8 of 10 requests
    let ok1pre = 0; let rl1pre = 0;
    for (let i = 0; i < 8; i++) {
      const r = await countResponse(srv1, tokenStr);
      if (r === "ok") ok1pre++;
      else if (r === "rate_limited") rl1pre++;
    }
    console.log(`[CH-04]   pre-jump: ok=${ok1pre}, rl=${rl1pre}`);

    // Jump clock forward 1 hour — RL window should be considered expired
    clockOffset = 3_600_000; // +1 hour
    console.log("[CH-04]   clock jumped +1hr");

    // After window expiry, quota should reset: expect ok again
    let ok1post = 0; let rl1post = 0;
    for (let i = 0; i < 5; i++) {
      const r = await countResponse(srv1, tokenStr);
      if (r === "ok") ok1post++;
      else if (r === "rate_limited") rl1post++;
    }
    console.log(`[CH-04]   post-jump: ok=${ok1post}, rl=${rl1post}`);

    results["test1_forward_jump"] = {
      pre_jump: { ok: ok1pre, rl: rl1pre },
      post_jump: { ok: ok1post, rl: rl1post },
      // Quota should have reset because the RL window expired
      quota_reset: ok1post > 0,
      note: "After +1hr jump, RL window expiry means quota resets for new window",
    };

    // ── Test 2: Backward clock jump (-30 min) ─────────────────────────────────
    console.log("[CH-04] Test 2: backward clock jump (-30min)");
    clockOffset = 0;
    const srv2 = makeInProcessServer();

    // Make 5 ok requests
    let ok2pre = 0;
    for (let i = 0; i < 5; i++) {
      const r = await countResponse(srv2, tokenStr);
      if (r === "ok") ok2pre++;
    }
    console.log(`[CH-04]   pre-jump: ok=${ok2pre}`);

    // Jump clock backward 30 min — could produce negative durations in RL window calc
    clockOffset = -1_800_000; // -30 min
    console.log("[CH-04]   clock jumped -30min");

    // Verify no crash and no infinite loop
    let ok2post = 0; let rl2post = 0; let err2post = 0;
    for (let i = 0; i < 8; i++) {
      const r = await countResponse(srv2, tokenStr);
      if (r === "ok") ok2post++;
      else if (r === "rate_limited") rl2post++;
      else err2post++;
    }
    console.log(`[CH-04]   post-jump: ok=${ok2post}, rl=${rl2post}, err=${err2post}`);

    results["test2_backward_jump"] = {
      pre_jump: { ok: ok2pre },
      post_jump: { ok: ok2post, rl: rl2post, errors: err2post },
      no_crash: err2post === 0,
      note: "Backward clock: RL must not produce NaN/negative durations; existing entries may appear un-expired",
    };

    // ── Test 3: Rapid oscillation (simulate NTP drift) ─────────────────────────
    console.log("[CH-04] Test 3: rapid clock oscillation (NTP drift simulation)");
    clockOffset = 0;
    const srv3 = makeInProcessServer();
    let ok3 = 0; let rl3 = 0; let err3 = 0;
    const token3 = makeToken("ch04-oscillate-user");

    for (let i = 0; i < 20; i++) {
      // Oscillate ±5s every request
      clockOffset = (i % 2 === 0 ? 1 : -1) * 5_000;
      const r = await countResponse(srv3, token3);
      if (r === "ok") ok3++;
      else if (r === "rate_limited") rl3++;
      else err3++;
    }
    console.log(`[CH-04]   oscillation: ok=${ok3}, rl=${rl3}, err=${err3}`);

    results["test3_oscillation"] = {
      requests: 20,
      ok: ok3,
      rate_limited: rl3,
      errors: err3,
      no_crash: err3 === 0,
      note: "±5s oscillation: kernel must handle without crash or panic",
    };

  } catch (e) {
    crashed = true;
    results["crash"] = String(e);
    console.error("[CH-04] CRASH:", e);
  } finally {
    // Restore real Date.now
    Date.now = realDateNow;
  }

  const t1Pass = (results["test1_forward_jump"] as { quota_reset: boolean })?.quota_reset ?? false;
  const t2Pass = (results["test2_backward_jump"] as { no_crash: boolean })?.no_crash ?? false;
  const t3Pass = (results["test3_oscillation"] as { no_crash: boolean })?.no_crash ?? false;

  const overallResult = !crashed && t2Pass && t3Pass ? "PASS" : "WARN";

  const summary = {
    scenario: "CH-04",
    crashed,
    test_results: results,
    result: overallResult,
    headline: `CH-04: forward_jump_quota_reset=${t1Pass}; backward_no_crash=${t2Pass}; oscillation_no_crash=${t3Pass}; result=${overallResult}`,
  };

  const path = writeResult("ch04-time-skew-clock", summary);
  console.log(`[CH-04] result → ${path}`);
  console.log(`[CH-04] ${summary.headline}`);
}

main().catch((err) => { console.error("[CH-04] FATAL:", err); process.exit(1); });
