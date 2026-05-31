#!/usr/bin/env tsx
/**
 * OBS-01 — Provider 5xx debugging
 *
 * Configure a tool to call a mocked provider that returns HTTP 503.
 * Capture all logs + metrics + audit events for that request.
 * Score: can an SRE identify (tool name, provider, status, retry count)?
 */

import { createObsHost, callToolRequest, PRO_TOKEN, drainSinks } from "../host.js";

async function main() {
  console.log("[OBS-01] Provider 5xx debugging");

  // Mock provider that always returns 503
  const provider503 = {
    async get(_path: string): Promise<any> {
      const err = Object.assign(new Error("HTTP 503 from upstream Cloudflare API"), {
        status: 503,
        provider: "cloudflare",
      });
      throw err;
    },
  };

  const host = createObsHost({ providerOverride: provider503 });

  const req = callToolRequest(
    "cf_zone_readiness_check",
    { domain_name: "example.com", account_id: "acct-001" },
    PRO_TOKEN,
    "obs01-req-1",
  );

  host.sinks.reset();
  const resp = await host.handleRequest(req);
  await drainSinks();

  const body = await resp.json() as any;

  console.log("[OBS-01] HTTP status:", resp.status);
  console.log("[OBS-01] Response isError:", body.result?.isError);

  // ─── Signal analysis ────────────────────────────────────────────────────

  const logs = host.sinks.logs;
  const metrics = host.sinks.metrics;
  const audits = host.sinks.audits;

  // Score each SRE question
  const canIdentifyToolName = logs.some(l => l.toolName === "cf_zone_readiness_check")
    || audits.some(a => a.toolName === "cf_zone_readiness_check")
    || metrics.some(m => m.labels["tool_name"] === "cf_zone_readiness_check");

  const canIdentifyStatus = logs.some(l => l.status === "error")
    || metrics.some(m => m.labels["status"] === "error");

  // Provider name surfaced? Check response body (tool content) and logs.
  // The kernel converts the error via handleError — does the content mention "provider"?
  const responseContent = JSON.stringify(body);
  const providerMentioned = responseContent.includes("provider") || responseContent.includes("server error");

  // Retry count — kernel has no retry logic; retry=0 is implicit (single attempt)
  const retryCountSurfaced = false; // kernel does NOT retry; no retry_count signal

  // Request ID correlation
  const requestIdInLogs = logs.some(l => l.requestId === "obs01-req-1");

  const scores = {
    "tool_name_in_signals": canIdentifyToolName,
    "error_status_in_signals": canIdentifyStatus,
    "provider_error_type_in_response": providerMentioned,
    "retry_count_surfaced": retryCountSurfaced,  // FINDING: missing
    "request_id_correlation": requestIdInLogs,
  };

  const debuggable = canIdentifyToolName && canIdentifyStatus;

  console.log("[OBS-01] Signal capture:");
  console.log("  logs:", JSON.stringify(logs));
  console.log("  metrics:", JSON.stringify(metrics));
  console.log("  audits:", JSON.stringify(audits));
  console.log("[OBS-01] Scores:", JSON.stringify(scores, null, 2));
  console.log("[OBS-01] Debuggable:", debuggable);

  const missing: string[] = [];
  if (!canIdentifyToolName) missing.push("tool_name");
  if (!canIdentifyStatus) missing.push("error_status");
  if (!retryCountSurfaced) missing.push("retry_count (no retry logic)");
  if (!requestIdInLogs) missing.push("request_id_in_logs");
  if (!providerMentioned) missing.push("provider_name_surfaced");

  const result = {
    scenario: "OBS-01",
    debuggable,
    missing_signals: missing,
    log_count: logs.length,
    metric_count: metrics.length,
    audit_count: audits.length,
    scores,
  };

  console.log("[OBS-01] RESULT:", JSON.stringify(result, null, 2));

  if (!debuggable) {
    console.error("[OBS-01] FAIL: SRE cannot identify incident from signals");
    process.exit(1);
  }
  console.log("[OBS-01] PASS");
}

main().catch((err) => { console.error("[OBS-01] FATAL:", err); process.exit(1); });
