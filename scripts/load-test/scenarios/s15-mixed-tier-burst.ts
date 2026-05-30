#!/usr/bin/env tsx
/**
 * S15 — Mixed-tier mass burst
 *
 * 4 plan tiers × 250 users each × interleaved bursts. We measure:
 *   - Premium gating: free users get an error on premium tools
 *   - Rate-limit fairness across plans (low RL_MAX to provoke 429s)
 *   - p99 per plan
 *
 * The kernel inline JWT identity supports plan in {"free","pro"} — the
 * fixture token format uses plan="free" or "pro". For "team" and
 * "enterprise" we mint pro-equivalent tokens and *tag* them by plan in
 * the user_id namespace so we can bucket results.
 */

import {
  startHost,
  makeToken,
  callPayload,
  postRpc,
  summarise,
  writeResult,
} from "../lib/host.js";

interface PlanRow {
  plan: "free" | "pro" | "team" | "enterprise";
  users: number;
  reqsPerUser: number;
  tool: string; // premium or free
}

// 4 tiers × 250 users × 60 reqs = 60 000 total
const PLANS: PlanRow[] = [
  { plan: "free", users: 250, reqsPerUser: 60, tool: "cf_dns_incident_triage" /* PREMIUM → expect 403 */ },
  { plan: "pro", users: 250, reqsPerUser: 60, tool: "cf_dns_incident_triage" /* PREMIUM → ok */ },
  { plan: "team", users: 250, reqsPerUser: 60, tool: "cf_dns_incident_triage" /* PREMIUM → ok (we mint as pro) */ },
  { plan: "enterprise", users: 250, reqsPerUser: 60, tool: "cf_dns_incident_triage" /* PREMIUM → ok */ },
];

const RL_MAX = 50; // per-user 60 reqs > RL_MAX → forces some rate-limit on each user

async function main(): Promise<void> {
  console.log("[S15] booting host with RL_MAX=50/user, 4 tiers × 250 users × 60 reqs");
  const host = await startHost({ port: 8815, rateLimitMax: RL_MAX });

  try {
    // Build a flat task list interleaved by user position (so plans mix in time)
    interface Task {
      plan: PlanRow["plan"];
      userId: string;
      token: string;
      tool: string;
    }
    const tasks: Task[] = [];
    for (let r = 0; r < PLANS[0]!.reqsPerUser; r++) {
      for (const p of PLANS) {
        for (let u = 0; u < p.users; u++) {
          const userId = `s15-${p.plan}-${u}`;
          const jwtPlan: "free" | "pro" = p.plan === "free" ? "free" : "pro";
          tasks.push({
            plan: p.plan,
            userId,
            token: makeToken(userId, jwtPlan),
            tool: p.tool,
          });
        }
      }
    }

    console.log(`[S15] firing ${tasks.length} requests, concurrency=200`);

    // Per-plan accumulators
    const buckets: Record<string, { ok: number; rl: number; err: number; latencies: number[]; premiumDenied: number }> = {
      free: { ok: 0, rl: 0, err: 0, latencies: [], premiumDenied: 0 },
      pro: { ok: 0, rl: 0, err: 0, latencies: [], premiumDenied: 0 },
      team: { ok: 0, rl: 0, err: 0, latencies: [], premiumDenied: 0 },
      enterprise: { ok: 0, rl: 0, err: 0, latencies: [], premiumDenied: 0 },
    };

    const t0 = performance.now();
    const CONCURRENCY = 200;
    let next = 0;

    const workers = Array.from({ length: CONCURRENCY }, async () => {
      while (true) {
        const i = next++;
        if (i >= tasks.length) return;
        const task = tasks[i]!;
        const out = await postRpc(host.baseUrl, callPayload(i, task.tool, { domain: "x.example.com", account_id: "acct-001" }), task.token);
        const b = buckets[task.plan]!;
        b.latencies.push(out.latencyMs);
        if (out.status === "rate_limited") b.rl++;
        else if (out.status === "error") {
          b.err++;
          // Premium denial surfaces as error with code like "tool_not_allowed" / similar
          if (out.errorCode && (out.errorCode.includes("premium") || out.errorCode.includes("forbidden") || out.errorCode === "tool_not_allowed" || out.errorCode === "scope_denied")) {
            b.premiumDenied++;
          }
        }
        else b.ok++;
      }
    });

    await Promise.all(workers);
    const elapsedMs = performance.now() - t0;

    const perPlan = Object.entries(buckets).map(([plan, b]) => ({
      plan,
      ok: b.ok,
      rate_limited: b.rl,
      errors: b.err,
      premium_denied_estimate: b.premiumDenied,
      latency: summarise(b.latencies),
    }));

    const summary = {
      plans: PLANS,
      rl_max_per_user: RL_MAX,
      total_requests: tasks.length,
      elapsed_ms: elapsedMs,
      rps: tasks.length / (elapsedMs / 1000),
      per_plan: perPlan,
      headline: `60K mixed-tier reqs in ${(elapsedMs / 1000).toFixed(1)}s; free errors=${perPlan[0]!.errors} (premium gating); rate-limits per plan: free=${perPlan[0]!.rate_limited} pro=${perPlan[1]!.rate_limited} team=${perPlan[2]!.rate_limited} ent=${perPlan[3]!.rate_limited}`,
    };
    const path = writeResult("s15-mixed-tier-burst", summary);
    console.log(`[S15] result → ${path}`);
    console.log(`[S15] ${summary.headline}`);
  } finally {
    await host.stop();
  }
}

main().catch((err) => { console.error("[S15] FATAL:", err); process.exit(1); });
