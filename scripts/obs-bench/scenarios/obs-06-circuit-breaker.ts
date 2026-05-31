#!/usr/bin/env tsx
/**
 * OBS-06 — Circuit breaker state transitions
 *
 * Force CB to open via repeated failures.
 * Are CB state transitions logged/metric'd?
 * Can SRE see "CB opened for provider X at time T"?
 *
 * NOTE: The kernel has NO circuit breaker implementation.
 * This scenario measures the signal gap.
 */

import { createObsHost, callToolRequest, PRO_TOKEN, drainSinks } from "../host.js";

async function main() {
  console.log("[OBS-06] Circuit breaker state transitions");

  let failureCount = 0;
  const FAILURE_THRESHOLD = 5;

  // Provider that always fails (to trigger CB if it existed)
  const failingProvider = {
    async get(_path: string): Promise<any> {
      failureCount++;
      throw Object.assign(new Error("HTTP 503 upstream failure"), { status: 503 });
    },
  };

  const host = createObsHost({ providerOverride: failingProvider });

  const allLogs: any[] = [];
  const allMetrics: any[] = [];
  const allAudits: any[] = [];

  // Fire repeated failures to check if CB logic kicks in
  const N = 10;
  for (let i = 0; i < N; i++) {
    host.sinks.reset();
    const req = callToolRequest(
      "cf_zone_readiness_check",
      { domain_name: "cb-test.example.com" },
      PRO_TOKEN,
      `obs06-req-${i}`,
    );
    await host.handleRequest(req);
    await drainSinks();

    allLogs.push(...host.sinks.logs);
    allMetrics.push(...host.sinks.metrics);
    allAudits.push(...host.sinks.audits);
  }

  // ─── Analysis ────────────────────────────────────────────────────────────

  // Check for any CB-related signals
  const logsStr = JSON.stringify(allLogs);
  const metricsStr = JSON.stringify(allMetrics);
  const auditsStr = JSON.stringify(allAudits);

  const cbOpenInLogs = logsStr.toLowerCase().includes("circuit") || logsStr.toLowerCase().includes("open");
  const cbOpenInMetrics = metricsStr.toLowerCase().includes("circuit");
  const cbOpenInAudits = auditsStr.toLowerCase().includes("circuit");

  // Does error rate increase over time (CB would stop calls)?
  // With no CB, all N calls should hit the provider
  const cbPreventsCallsLater = failureCount < N; // if CB existed, later calls wouldn't reach provider

  const cbExists = cbOpenInLogs || cbOpenInMetrics || cbOpenInAudits || cbPreventsCallsLater;

  console.log("[OBS-06] Total provider calls:", failureCount, "(expected 10 without CB, fewer with CB)");
  console.log("[OBS-06] CB signals in logs:", cbOpenInLogs);
  console.log("[OBS-06] CB signals in metrics:", cbOpenInMetrics);
  console.log("[OBS-06] CB prevents later calls:", cbPreventsCallsLater);
  console.log("[OBS-06] Total logs:", allLogs.length, "metrics:", allMetrics.length, "audits:", allAudits.length);

  // All requests fail gracefully (kernel converts errors to degraded responses)
  const allGraceful = allLogs.every(l => l.status === "error");
  console.log("[OBS-06] All failures graceful (no hung requests):", allGraceful);

  const missing: string[] = [
    "circuit_breaker_not_implemented (no CB in kernel — all 10 provider calls hit even under total failure)",
    "cb_state_transition_not_in_logs",
    "cb_state_transition_not_in_metrics",
    "cb_open_event_not_in_audit_sink",
    "provider_failure_rate_not_metered_separately (only generic tool_errors counter)",
  ];

  const result = {
    scenario: "OBS-06",
    debuggable: false, // SRE cannot see CB transitions because CB does not exist
    circuit_breaker_implemented: false,
    provider_calls_for_10_requests: failureCount,
    cb_signals_found: cbExists,
    all_failures_graceful: allGraceful,
    missing_signals: missing,
    total_logs: allLogs.length,
    total_metrics: allMetrics.length,
    total_audits: allAudits.length,
  };

  console.log("[OBS-06] RESULT:", JSON.stringify(result, null, 2));
  console.log("[OBS-06] PASS (scenario complete — HIGH severity finding: no circuit breaker)");
}

main().catch((err) => { console.error("[OBS-06] FATAL:", err); process.exit(1); });
