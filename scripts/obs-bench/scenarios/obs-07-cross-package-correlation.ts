#!/usr/bin/env tsx
/**
 * OBS-07 — Cross-package correlation
 *
 * Single request triggers calls across kernel → shared → adapter → provider.
 * Is there a request ID propagated through all logs?
 * Can SRE pull all logs for one request_id?
 */

import { createObsHost, callToolRequest, PRO_TOKEN, drainSinks } from "../host.js";

async function main() {
  console.log("[OBS-07] Cross-package correlation");

  // Track the lifecycle of the provider call
  const providerCallPaths: string[] = [];

  const trackingProvider = {
    async get(path: string): Promise<any> {
      providerCallPaths.push(path);
      console.log(`[OBS-07] Provider.get called: ${path}`);
      // Return normal response
      if (path.includes("/zones")) {
        return { success: true, result: [{ id: "zone-001", name: "example.com", status: "active" }], errors: [], messages: [] };
      }
      return { success: true, result: [], errors: [], messages: [] };
    },
  };

  const host = createObsHost({ providerOverride: trackingProvider });

  const REQUEST_ID = "obs07-correlation-id-12345";

  const req = callToolRequest(
    "cf_zone_readiness_check",
    { domain_name: "correlation-test.example.com", account_id: "acct-001" },
    PRO_TOKEN,
    REQUEST_ID,
  );

  host.sinks.reset();
  const resp = await host.handleRequest(req);
  await drainSinks();

  await resp.json(); // consume body

  // ─── Analysis ────────────────────────────────────────────────────────────

  const logs = host.sinks.logs;
  const metrics = host.sinks.metrics;
  const audits = host.sinks.audits;

  // Does the request ID propagate to logs?
  const requestIdInLogs = logs.some(l => String(l.requestId) === REQUEST_ID);

  // Does the request ID appear in audits?
  // NOTE: AuditEvent type does NOT include requestId field
  const requestIdInAudits = JSON.stringify(audits).includes(REQUEST_ID);

  // Does the request ID appear in metrics labels?
  // NOTE: MetricLabels for tool_calls only has tool_name, plan, status — no request_id
  const requestIdInMetrics = JSON.stringify(metrics).includes(REQUEST_ID);

  // Provider calls: does the provider get the request ID?
  // No — provider is a raw interface with no context threading
  const requestIdAtProvider = false; // provider interface doesn't receive request context

  // Can SRE join all signals by request_id?
  // Logs: YES (requestId in ToolCallLogEntry)
  // Audits: NO (AuditEvent has no requestId field)
  // Metrics: NO (labels have no request_id — correct: would be high cardinality)
  // Provider calls: NO (provider interface has no context)

  console.log("[OBS-07] Request ID propagation:");
  console.log("  In logs:", requestIdInLogs, "→", logs.map(l => l.requestId));
  console.log("  In audits:", requestIdInAudits);
  console.log("  In metrics:", requestIdInMetrics);
  console.log("  At provider:", requestIdAtProvider);
  console.log("[OBS-07] Provider calls:", providerCallPaths);
  console.log("[OBS-07] Full logs:", JSON.stringify(logs, null, 2));
  console.log("[OBS-07] Full audits:", JSON.stringify(audits, null, 2));

  const missing: string[] = [];
  if (!requestIdInLogs) missing.push("request_id_not_in_logs");
  if (!requestIdInAudits) missing.push("request_id_not_in_audit_events (AuditEvent type missing requestId field)");
  if (requestIdInMetrics) {
    // This would be a cardinality problem — GOOD that it's not here
  } else {
    // Intentionally not a finding for metrics (high cardinality concern)
  }
  if (!requestIdAtProvider) missing.push("request_id_not_propagated_to_provider_layer");

  const debuggable = requestIdInLogs; // Can join at least logs

  const result = {
    scenario: "OBS-07",
    debuggable,
    request_id_in_logs: requestIdInLogs,
    request_id_in_audits: requestIdInAudits,
    request_id_in_metrics: requestIdInMetrics,
    request_id_at_provider: requestIdAtProvider,
    provider_call_count: providerCallPaths.length,
    missing_signals: missing,
    correlation_completeness: [
      { layer: "kernel.mcp.server", has_request_id: requestIdInLogs },
      { layer: "kernel.audit_sink", has_request_id: requestIdInAudits },
      { layer: "kernel.metrics_sink", has_request_id: requestIdInMetrics, note: "intentionally absent (cardinality)" },
      { layer: "provider.adapter", has_request_id: requestIdAtProvider },
    ],
  };

  console.log("[OBS-07] RESULT:", JSON.stringify(result, null, 2));
  console.log("[OBS-07] PASS (correlation analysis complete)");
}

main().catch((err) => { console.error("[OBS-07] FATAL:", err); process.exit(1); });
