/**
 * scripts/load-test/k6-scenarios/read-heavy.js
 *
 * Generic k6 load scenario for read-only MCP tool calls.
 *
 * Target SLA: 100 RPS sustained for 5 minutes, p99 < 2 s, error rate < 1 %.
 *
 * Configuration (environment variables):
 *   BASE_URL          — MCP endpoint (default: http://localhost:8787/mcp)
 *   HUGR_SMOKE_TOKEN  — Bearer token (default: smoke-dev-token)
 *
 * Run:
 *   k6 run scripts/load-test/k6-scenarios/read-heavy.js
 *   # or via the wrapper:
 *   ./scripts/load-test/run.sh read-heavy
 */

import http from "k6/http";
import { check, sleep } from "k6";
import { Rate, Trend, Counter } from "k6/metrics";

// ---------------------------------------------------------------------------
// Custom metrics
// ---------------------------------------------------------------------------

const errorRate = new Rate("tool_error_rate");
const toolDuration = new Trend("tool_duration_ms", true);
const toolCalls = new Counter("tool_calls_total");

// ---------------------------------------------------------------------------
// Scenario configuration
// ---------------------------------------------------------------------------

export const options = {
  scenarios: {
    read_heavy: {
      executor: "constant-arrival-rate",
      // Ramp to 100 RPS over 30 s, sustain for 5 min, ramp down 30 s
      rate: 100,
      timeUnit: "1s",
      duration: "5m30s",
      preAllocatedVUs: 50,
      maxVUs: 200,
      startTime: "30s",
    },
    ramp_up: {
      executor: "ramping-arrival-rate",
      startRate: 0,
      timeUnit: "1s",
      stages: [{ target: 100, duration: "30s" }],
      preAllocatedVUs: 10,
      maxVUs: 60,
    },
  },
  thresholds: {
    // p99 < 2 s
    tool_duration_ms: ["p(99)<2000"],
    // error rate < 1 %
    tool_error_rate: ["rate<0.01"],
    // http errors < 1 %
    http_req_failed: ["rate<0.01"],
  },
  summaryTrendStats: ["min", "med", "p(90)", "p(95)", "p(99)", "max"],
};

// ---------------------------------------------------------------------------
// Read-only tool call payloads (rotate through these to simulate breadth)
// ---------------------------------------------------------------------------

const BASE_URL = __ENV.BASE_URL
  ? `${__ENV.BASE_URL}/mcp`
  : "http://localhost:8787/mcp";

const SMOKE_TOKEN = __ENV.HUGR_SMOKE_TOKEN || "smoke-dev-token";

const TOOL_PAYLOADS = [
  // Cloudflare — no-arg or lightweight reads
  {
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: {
      name: "cf_weekly_threat_landscape",
      arguments: {},
    },
  },
  {
    jsonrpc: "2.0",
    id: 2,
    method: "tools/call",
    params: {
      name: "cf_zone_readiness_check",
      arguments: {
        domain_name: "acme-corp-demo.com",
        account_id: process.env.CF_ACCOUNT_ID ?? "<cf-account-id>",
      },
    },
  },
  {
    jsonrpc: "2.0",
    id: 3,
    method: "tools/call",
    params: {
      name: "cf_storage_usage_analysis",
      arguments: {
        account_id: process.env.CF_ACCOUNT_ID ?? "<cf-account-id>",
      },
    },
  },
  // tools/list — cheapest possible read; measures server overhead
  {
    jsonrpc: "2.0",
    id: 4,
    method: "tools/list",
    params: {},
  },
];

const HEADERS = {
  "Content-Type": "application/json",
  Authorization: `Bearer ${SMOKE_TOKEN}`,
};

// ---------------------------------------------------------------------------
// VU main function
// ---------------------------------------------------------------------------

let callIndex = 0;

export default function () {
  // Round-robin through payloads so each VU exercises different tools
  const payload = TOOL_PAYLOADS[callIndex % TOOL_PAYLOADS.length];
  callIndex++;

  const start = Date.now();
  const res = http.post(BASE_URL, JSON.stringify(payload), { headers: HEADERS });
  const elapsed = Date.now() - start;

  toolCalls.add(1);
  toolDuration.add(elapsed);

  const ok = check(res, {
    "status is 200": (r) => r.status === 200,
    "no json-rpc error": (r) => {
      try {
        const body = JSON.parse(r.body);
        return !body.error;
      } catch {
        return false;
      }
    },
  });

  errorRate.add(!ok);

  // Small think-time to avoid thundering-herd within a VU
  sleep(0.1);
}

// ---------------------------------------------------------------------------
// Summary hook — appended to k6 printed output
// ---------------------------------------------------------------------------

export function handleSummary(data) {
  const p99 = data.metrics.tool_duration_ms?.values?.["p(99)"] ?? "n/a";
  const errRate = (data.metrics.tool_error_rate?.values?.rate ?? 0) * 100;
  const total = data.metrics.tool_calls_total?.values?.count ?? 0;

  console.log("\n--- HuGR Load Test Summary ---");
  console.log(`  Total tool calls : ${total}`);
  console.log(`  p99 latency      : ${typeof p99 === "number" ? p99.toFixed(0) + " ms" : p99}`);
  console.log(`  Error rate       : ${typeof errRate === "number" ? errRate.toFixed(2) + "%" : errRate}`);
  console.log("------------------------------");

  // Return the default JSON + text outputs
  return {
    stdout: JSON.stringify(data),
  };
}
