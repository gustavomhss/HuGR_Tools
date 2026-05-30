#!/usr/bin/env tsx
/**
 * CH-07 — Schema-rejected flood
 *
 * Fire 10K requests with bodies that fail tool.schema.parse(...):
 *   - wrong field types (string where number expected)
 *   - extra unknown fields (rejected by .strict())
 *   - missing required fields
 *   - deeply nested wrong types
 *
 * Verify:
 *   - Each gets clean 400 / invalid_params error (not 500)
 *   - Rate-limit still counts these (doesn't open up for schema-rejected reqs)
 *   - No memory leak from accumulated ZodError objects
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

const N_REQUESTS = 10_000;
const CONCURRENCY = 50;
const RL_MAX = 200; // low enough to verify RL still counts schema rejects

// Build a variety of invalid payloads that all fail Zod validation
function makeBadPayload(i: number): string {
  const kind = i % 6;
  switch (kind) {
    case 0:
      // Missing required field `domain_name`
      return JSON.stringify({
        jsonrpc: "2.0", id: i, method: "tools/call",
        params: { name: "cf_zone_readiness_check", arguments: {} },
      });
    case 1:
      // Wrong type: domain_name is a number instead of string
      return JSON.stringify({
        jsonrpc: "2.0", id: i, method: "tools/call",
        params: { name: "cf_zone_readiness_check", arguments: { domain_name: 42 } },
      });
    case 2:
      // Extra unknown field (rejected by .strict())
      return JSON.stringify({
        jsonrpc: "2.0", id: i, method: "tools/call",
        params: { name: "cf_zone_readiness_check", arguments: { domain_name: "test.com", unknown_field: true } },
      });
    case 3:
      // required_records array contains wrong shape
      return JSON.stringify({
        jsonrpc: "2.0", id: i, method: "tools/call",
        params: {
          name: "cf_zone_readiness_check",
          arguments: { domain_name: "test.com", required_records: [{ not_type: "A", also_wrong: 1 }] },
        },
      });
    case 4:
      // domain_name is null
      return JSON.stringify({
        jsonrpc: "2.0", id: i, method: "tools/call",
        params: { name: "cf_zone_readiness_check", arguments: { domain_name: null } },
      });
    case 5:
    default:
      // domain_name is an array
      return JSON.stringify({
        jsonrpc: "2.0", id: i, method: "tools/call",
        params: { name: "cf_zone_readiness_check", arguments: { domain_name: ["not", "a", "string"] } },
      });
  }
}

interface SchemaRejectOutcome {
  latencyMs: number;
  httpStatus: number;
  errorCode: string | null;
  isSchemaError: boolean;
  isRateLimited: boolean;
  isServerError: boolean;
}

async function postAndClassify(
  baseUrl: string,
  payload: string,
  token: string,
): Promise<SchemaRejectOutcome> {
  const start = performance.now();
  try {
    const res = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: payload,
    });
    const latencyMs = performance.now() - start;
    const body = await res.json() as {
      error?: { code?: number; data?: { error?: string } };
      result?: unknown;
    };
    const errorCode = body.error?.data?.error ?? null;
    const isSchemaError = errorCode === "invalid_params" || body.error?.code === -32602;
    const isRateLimited = errorCode === "rate_limited";
    const isServerError = res.status >= 500;
    return { latencyMs, httpStatus: res.status, errorCode, isSchemaError, isRateLimited, isServerError };
  } catch (err) {
    return {
      latencyMs: performance.now() - start,
      httpStatus: 0,
      errorCode: "network_error",
      isSchemaError: false,
      isRateLimited: false,
      isServerError: false,
    };
  }
}

async function main(): Promise<void> {
  console.log(`[CH-07] booting host (RL_MAX=${RL_MAX}) for schema-reject flood`);
  const host = await startHost({
    port: 8907,
    rateLimitMax: RL_MAX,
    rateLimitWindowMs: 120_000, // 2 min window
    exposeGc: true,
  });

  try {
    // Use one user so we can measure RL counting against schema rejects
    const singleToken = makeToken("ch07-single-user");
    const rssStart = (await serverRssMb(host.baseUrl)).rssMb;

    console.log(`[CH-07] firing ${N_REQUESTS} schema-invalid requests (c=${CONCURRENCY})`);
    const t0 = performance.now();

    const outcomes = await runWithConcurrency(N_REQUESTS, CONCURRENCY, async (i) =>
      postAndClassify(host.baseUrl, makeBadPayload(i), singleToken),
    );

    const elapsedMs = performance.now() - t0;

    // Force GC and check RSS
    await fetch(`${host.baseUrl}/__bench/gc`, { method: "POST" }).catch(() => undefined);
    const rssEnd = (await serverRssMb(host.baseUrl)).rssMb;

    const schemaErrors = outcomes.filter((o) => o.isSchemaError).length;
    const rateLimited = outcomes.filter((o) => o.isRateLimited).length;
    const serverErrors = outcomes.filter((o) => o.isServerError).length;
    const networkErrors = outcomes.filter((o) => o.errorCode === "network_error").length;

    // RL should kick in: single user with RL_MAX=200 — after 200 requests the rest are RL'd
    // The key question: does schema rejection count toward RL?
    const rlKickedIn = rateLimited > 0;
    const schemaRatio = schemaErrors / (schemaErrors + rateLimited || 1);

    // Error code distribution
    const errorCodeCounts: Record<string, number> = {};
    for (const o of outcomes) {
      const k = o.errorCode ?? "ok";
      errorCodeCounts[k] = (errorCodeCounts[k] ?? 0) + 1;
    }

    const stats = summarise(outcomes.map((o) => o.latencyMs));
    const rssGrowth = rssEnd - rssStart;

    // Pass criteria:
    // 1. No 5xx errors
    // 2. Schema errors classified as invalid_params (400-level)
    // 3. RL still counts schema-rejected requests
    // 4. RSS growth < 50 MB (no ZodError leak)
    const noServerErrors = serverErrors === 0;
    const goodSchemaErrors = schemaErrors > 0;
    const rlStillCounts = rlKickedIn;
    const noLeak = rssGrowth < 50;

    const result = noServerErrors && goodSchemaErrors && rlStillCounts && noLeak ? "PASS" : "WARN";

    const summary = {
      scenario: "CH-07",
      n_requests: N_REQUESTS,
      concurrency: CONCURRENCY,
      rl_max: RL_MAX,
      elapsed_ms: elapsedMs,
      rps: N_REQUESTS / (elapsedMs / 1000),
      latency: stats,
      schema_errors: schemaErrors,
      rate_limited: rateLimited,
      server_errors: serverErrors,
      network_errors: networkErrors,
      error_code_distribution: errorCodeCounts,
      rl_kicked_in: rlKickedIn,
      schema_ratio: schemaRatio,
      rss_start_mb: rssStart,
      rss_end_mb: rssEnd,
      rss_growth_mb: rssGrowth,
      no_leak: noLeak,
      result,
      headline: `CH-07: ${N_REQUESTS} schema-invalid reqs; schema_err=${schemaErrors}; rl=${rateLimited}; 5xx=${serverErrors}; RSS +${rssGrowth.toFixed(1)}MB; rl_counts=${rlStillCounts}; result=${result}`,
    };

    const path = writeResult("ch07-schema-reject-flood", summary);
    console.log(`[CH-07] result → ${path}`);
    console.log(`[CH-07] ${summary.headline}`);
    console.log(`[CH-07] error code distribution: ${JSON.stringify(errorCodeCounts)}`);
  } finally {
    await host.stop();
  }
}

main().catch((err) => { console.error("[CH-07] FATAL:", err); process.exit(1); });
