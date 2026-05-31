#!/usr/bin/env tsx
/**
 * OBS-08 — Sink event coverage matrix
 *
 * For 5 representative tool calls (success / 4xx schema / 5xx provider / timeout / RL):
 * enumerate the sink events fired.
 * Build a coverage matrix: outcome × sink event.
 * Identify outcomes that fire NO sink events (silent failures).
 */

import { createObsHost, callToolRequest, PRO_TOKEN, drainSinks, makeToken } from "../host.js";

interface SinkCoverage {
  outcome: string;
  httpStatus: number;
  logsCount: number;
  metricsCount: number;
  auditsCount: number;
  toolCallCounter: boolean;
  toolErrorCounter: boolean;
  durationHistogram: boolean;
  auditFired: boolean;
  logFired: boolean;
  silentFailure: boolean; // NO sink events at all
}

async function main() {
  console.log("[OBS-08] Sink event coverage matrix");

  const coverageResults: SinkCoverage[] = [];

  // ─── Outcome 1: Success ──────────────────────────────────────────────────

  {
    const host = createObsHost();
    host.sinks.reset();
    const req = callToolRequest("cf_zone_readiness_check", { domain_name: "ok.example.com" }, PRO_TOKEN, "obs08-ok");
    const resp = await host.handleRequest(req);
    await drainSinks();

    coverageResults.push({
      outcome: "success",
      httpStatus: resp.status,
      logsCount: host.sinks.logs.length,
      metricsCount: host.sinks.metrics.length,
      auditsCount: host.sinks.audits.length,
      toolCallCounter: host.sinks.metrics.some(m => m.metric === "tool_calls"),
      toolErrorCounter: host.sinks.metrics.some(m => m.metric === "tool_errors"),
      durationHistogram: host.sinks.metrics.some(m => m.metric === "tool_duration_ms"),
      auditFired: host.sinks.audits.length > 0,
      logFired: host.sinks.logs.length > 0,
      silentFailure: host.sinks.logs.length === 0 && host.sinks.metrics.length === 0 && host.sinks.audits.length === 0,
    });
    console.log("[OBS-08] success:", coverageResults[coverageResults.length - 1]);
  }

  // ─── Outcome 2: 4xx — Schema rejection ───────────────────────────────────

  {
    const host = createObsHost();
    host.sinks.reset();
    const req = new Request("http://localhost/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${PRO_TOKEN}` },
      body: JSON.stringify({
        jsonrpc: "2.0", id: "obs08-schema", method: "tools/call",
        params: { name: "cf_zone_readiness_check", arguments: { domain_name: 999 } }, // wrong type
      }),
    });
    const resp = await host.handleRequest(req);
    await drainSinks();

    coverageResults.push({
      outcome: "4xx_schema_rejection",
      httpStatus: resp.status,
      logsCount: host.sinks.logs.length,
      metricsCount: host.sinks.metrics.length,
      auditsCount: host.sinks.audits.length,
      toolCallCounter: host.sinks.metrics.some(m => m.metric === "tool_calls"),
      toolErrorCounter: host.sinks.metrics.some(m => m.metric === "tool_errors"),
      durationHistogram: host.sinks.metrics.some(m => m.metric === "tool_duration_ms"),
      auditFired: host.sinks.audits.length > 0,
      logFired: host.sinks.logs.length > 0,
      silentFailure: host.sinks.logs.length === 0 && host.sinks.metrics.length === 0 && host.sinks.audits.length === 0,
    });
    console.log("[OBS-08] 4xx_schema_rejection:", coverageResults[coverageResults.length - 1]);
  }

  // ─── Outcome 3: 5xx — Provider error ─────────────────────────────────────

  {
    const host = createObsHost({
      providerOverride: {
        async get() { throw Object.assign(new Error("HTTP 503 upstream"), { status: 503 }); },
      },
    });
    host.sinks.reset();
    const req = callToolRequest("cf_zone_readiness_check", { domain_name: "five-xx.example.com" }, PRO_TOKEN, "obs08-5xx");
    const resp = await host.handleRequest(req);
    await drainSinks();

    coverageResults.push({
      outcome: "5xx_provider_error",
      httpStatus: resp.status,
      logsCount: host.sinks.logs.length,
      metricsCount: host.sinks.metrics.length,
      auditsCount: host.sinks.audits.length,
      toolCallCounter: host.sinks.metrics.some(m => m.metric === "tool_calls"),
      toolErrorCounter: host.sinks.metrics.some(m => m.metric === "tool_errors"),
      durationHistogram: host.sinks.metrics.some(m => m.metric === "tool_duration_ms"),
      auditFired: host.sinks.audits.length > 0,
      logFired: host.sinks.logs.length > 0,
      silentFailure: host.sinks.logs.length === 0 && host.sinks.metrics.length === 0 && host.sinks.audits.length === 0,
    });
    console.log("[OBS-08] 5xx_provider_error:", coverageResults[coverageResults.length - 1]);
  }

  // ─── Outcome 4: Timeout ───────────────────────────────────────────────────

  {
    const host = createObsHost({
      providerOverride: {
        async get() {
          throw Object.assign(new Error("ETIMEDOUT: provider timed out"), { code: "ETIMEDOUT" });
        },
      },
    });
    host.sinks.reset();
    const req = callToolRequest("cf_zone_readiness_check", { domain_name: "timeout.example.com" }, PRO_TOKEN, "obs08-timeout");
    const resp = await host.handleRequest(req);
    await drainSinks();

    coverageResults.push({
      outcome: "timeout",
      httpStatus: resp.status,
      logsCount: host.sinks.logs.length,
      metricsCount: host.sinks.metrics.length,
      auditsCount: host.sinks.audits.length,
      toolCallCounter: host.sinks.metrics.some(m => m.metric === "tool_calls"),
      toolErrorCounter: host.sinks.metrics.some(m => m.metric === "tool_errors"),
      durationHistogram: host.sinks.metrics.some(m => m.metric === "tool_duration_ms"),
      auditFired: host.sinks.audits.length > 0,
      logFired: host.sinks.logs.length > 0,
      silentFailure: host.sinks.logs.length === 0 && host.sinks.metrics.length === 0 && host.sinks.audits.length === 0,
    });
    console.log("[OBS-08] timeout:", coverageResults[coverageResults.length - 1]);
  }

  // ─── Outcome 5: Rate-limited ──────────────────────────────────────────────

  {
    const host = createObsHost({ rateLimitMax: 0, rateLimitWindowMs: 60_000 }); // 0 requests allowed — immediate RL
    host.sinks.reset();
    const token = makeToken("obs08-rl-user", "pro");
    const req = callToolRequest("cf_zone_readiness_check", { domain_name: "rl.example.com" }, token, "obs08-rl");
    const resp = await host.handleRequest(req);
    await drainSinks();

    coverageResults.push({
      outcome: "rate_limited",
      httpStatus: resp.status,
      logsCount: host.sinks.logs.length,
      metricsCount: host.sinks.metrics.length,
      auditsCount: host.sinks.audits.length,
      toolCallCounter: host.sinks.metrics.some(m => m.metric === "tool_calls"),
      toolErrorCounter: host.sinks.metrics.some(m => m.metric === "tool_errors"),
      durationHistogram: host.sinks.metrics.some(m => m.metric === "tool_duration_ms"),
      auditFired: host.sinks.audits.length > 0,
      logFired: host.sinks.logs.length > 0,
      silentFailure: host.sinks.logs.length === 0 && host.sinks.metrics.length === 0 && host.sinks.audits.length === 0,
    });
    console.log("[OBS-08] rate_limited:", coverageResults[coverageResults.length - 1]);
  }

  // ─── Matrix output ────────────────────────────────────────────────────────

  const silentFailures = coverageResults.filter(r => r.silentFailure);

  console.log("\n[OBS-08] Coverage Matrix:");
  console.log("| Outcome              | HTTP | log | metric | audit | tool_calls | tool_errors | duration | silent |");
  console.log("|----------------------|------|-----|--------|-------|------------|-------------|----------|--------|");
  for (const r of coverageResults) {
    console.log(
      `| ${r.outcome.padEnd(20)} | ${String(r.httpStatus).padEnd(4)} | ${r.logFired ? "YES" : "NO "} | ${r.metricsCount > 0 ? "YES   " : "NO    "} | ${r.auditFired ? "YES  " : "NO   "} | ${r.toolCallCounter ? "YES       " : "NO        "} | ${r.toolErrorCounter ? "YES        " : "NO         "} | ${r.durationHistogram ? "YES     " : "NO      "} | ${r.silentFailure ? "YES   " : "NO    "} |`,
    );
  }

  console.log("\n[OBS-08] Silent failures (no sinks):", silentFailures.map(r => r.outcome));

  const result = {
    scenario: "OBS-08",
    debuggable: silentFailures.length < 3, // most outcomes should have some signal
    silent_failure_count: silentFailures.length,
    silent_failure_outcomes: silentFailures.map(r => r.outcome),
    coverage_matrix: coverageResults,
    missing_signals: silentFailures.map(r => `${r.outcome}: NO sink events fired`),
  };

  console.log("[OBS-08] RESULT:", JSON.stringify(result, null, 2));
  console.log("[OBS-08] PASS (coverage matrix complete)");
}

main().catch((err) => { console.error("[OBS-08] FATAL:", err); process.exit(1); });
