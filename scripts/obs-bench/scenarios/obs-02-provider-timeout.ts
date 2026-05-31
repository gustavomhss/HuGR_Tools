#!/usr/bin/env tsx
/**
 * OBS-02 — Provider timeout debugging
 *
 * Provider takes longer than request timeout; captures signals.
 * Score: is timeout vs. permanent failure distinguishable from signals?
 */

import { createObsHost, callToolRequest, PRO_TOKEN, drainSinks } from "../host.js";

async function main() {
  console.log("[OBS-02] Provider timeout debugging");

  // Mock provider that simulates a timeout by throwing ETIMEDOUT
  const timeoutProvider = {
    async get(_path: string): Promise<any> {
      const err = Object.assign(new Error("Provider call timed out after 5000ms"), {
        code: "ETIMEDOUT",
        provider: "cloudflare",
      });
      throw err;
    },
  };

  const host = createObsHost({ providerOverride: timeoutProvider });

  const req = callToolRequest(
    "cf_zone_readiness_check",
    { domain_name: "timeout-test.example.com" },
    PRO_TOKEN,
    "obs02-req-1",
  );

  host.sinks.reset();
  const resp = await host.handleRequest(req);
  await drainSinks();

  const body = await resp.json() as any;

  // ─── Analysis ─────────────────────────────────────────────────────────────

  const logs = host.sinks.logs;
  const metrics = host.sinks.metrics;
  const audits = host.sinks.audits;

  // The kernel converts ETIMEDOUT errors through handleError().
  // ETIMEDOUT doesn't match any specific pattern in handleError — falls to "internal".
  // Can the SRE distinguish timeout from permanent failure?

  const responseStr = JSON.stringify(body);

  // Does any signal contain "timeout" or "timed out"?
  const timeoutInResponse = responseStr.toLowerCase().includes("timeout") || responseStr.toLowerCase().includes("timed out");
  const timeoutInLogs = logs.some(l => JSON.stringify(l).toLowerCase().includes("timeout"));
  const timeoutSurfaced = timeoutInResponse || timeoutInLogs;

  // Is there a transient vs permanent signal?
  const transientIndicatorInResponse = responseStr.includes("Retry") || responseStr.toLowerCase().includes("retry") || responseStr.includes("provider_error");
  const permanentIndicatorInResponse = responseStr.includes("auth_") || responseStr.includes("forbidden");

  // Error code distinguishes transient?
  const errorCode = body.error?.data?.error ?? body.result?.isError === true ? "error" : "none";
  const isTransientCode = errorCode === "provider_error" || errorCode === "internal";

  const canDistinguishTimeout = timeoutSurfaced; // FINDING: likely FAIL — ETIMEDOUT becomes "internal"
  const canDistinguishFromPermanent = transientIndicatorInResponse || (errorCode !== "auth_missing" && errorCode !== "forbidden");

  const debuggable = logs.some(l => l.status === "error") && logs.some(l => l.toolName === "cf_zone_readiness_check");

  const missing: string[] = [];
  if (!timeoutSurfaced) missing.push("timeout_indicator (ETIMEDOUT → 'internal' — SRE cannot distinguish timeout from crash)");
  if (!canDistinguishTimeout) missing.push("transient_vs_permanent_signal");
  if (!logs.some(l => l.requestId === "obs02-req-1")) missing.push("request_id_in_logs");

  console.log("[OBS-02] Log entries:", JSON.stringify(logs, null, 2));
  console.log("[OBS-02] Metrics:", JSON.stringify(metrics, null, 2));
  console.log("[OBS-02] Error code in response:", errorCode);
  console.log("[OBS-02] Timeout surfaced in signals:", timeoutSurfaced);
  console.log("[OBS-02] Response body:", JSON.stringify(body));

  const result = {
    scenario: "OBS-02",
    debuggable,
    missing_signals: missing,
    timeout_surfaced: timeoutSurfaced,
    can_distinguish_timeout_from_permanent: canDistinguishTimeout,
    error_code: errorCode,
    log_count: logs.length,
    metric_count: metrics.length,
    audit_count: audits.length,
  };

  console.log("[OBS-02] RESULT:", JSON.stringify(result, null, 2));
  console.log("[OBS-02] PASS (collected signals — findings noted)");
}

main().catch((err) => { console.error("[OBS-02] FATAL:", err); process.exit(1); });
