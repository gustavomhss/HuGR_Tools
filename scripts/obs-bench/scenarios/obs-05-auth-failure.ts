#!/usr/bin/env tsx
/**
 * OBS-05 — Auth failure observability
 *
 * Send invalid bearer. Verify signals identify auth_missing vs auth_invalid vs auth_failed.
 * Verify bearer NEVER appears in any log/sink.
 */

import { createObsHost, drainSinks } from "../host.js";

const RAW_BEARER = "my-super-secret-token-should-never-appear-in-logs";

async function sendRequest(host: ReturnType<typeof createObsHost>, authHeader: string | null, body: string): Promise<{ resp: Response; bodyJson: any }> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (authHeader !== null) headers["Authorization"] = authHeader;
  const resp = await host.handleRequest(new Request("http://localhost/mcp", {
    method: "POST",
    headers,
    body,
  }));
  const bodyJson = await resp.json();
  await drainSinks();
  return { resp, bodyJson };
}

async function main() {
  console.log("[OBS-05] Auth failure observability");

  const host = createObsHost();
  const rpcBody = JSON.stringify({
    jsonrpc: "2.0", id: "obs05-req", method: "tools/call",
    params: { name: "cf_zone_readiness_check", arguments: { domain_name: "auth-test.example.com" } },
  });

  const scenarios = [
    { name: "auth_missing", authHeader: null },
    { name: "auth_invalid (bad base64)", authHeader: `Bearer ${RAW_BEARER}` },
    { name: "auth_invalid (empty bearer)", authHeader: "Bearer " },
    { name: "auth_invalid (no Bearer prefix)", authHeader: RAW_BEARER },
    { name: "auth_invalid (malformed payload)", authHeader: "Bearer dGhpcyBpcyBub3QgYSB2YWxpZCBwYXlsb2Fk" }, // valid b64 but not JSON
  ];

  const scenarioResults: Array<{
    name: string;
    httpStatus: number;
    errorCode: string | null;
    bearerInResponse: boolean;
    bearerInLogs: boolean;
    bearerInMetrics: boolean;
    bearerInAudits: boolean;
  }> = [];

  for (const scenario of scenarios) {
    host.sinks.reset();
    const { resp, bodyJson } = await sendRequest(host, scenario.authHeader, rpcBody);
    await drainSinks();

    const bodyStr = JSON.stringify(bodyJson);
    const logsStr = JSON.stringify(host.sinks.logs);
    const metricsStr = JSON.stringify(host.sinks.metrics);
    const auditsStr = JSON.stringify(host.sinks.audits);

    // Check if bearer EVER appears in signals
    const bearerInResponse = bodyStr.includes(RAW_BEARER);
    const bearerInLogs = logsStr.includes(RAW_BEARER);
    const bearerInMetrics = metricsStr.includes(RAW_BEARER);
    const bearerInAudits = auditsStr.includes(RAW_BEARER);

    const errorCode = (bodyJson as any)?.error?.data?.error ?? null;

    scenarioResults.push({
      name: scenario.name,
      httpStatus: resp.status,
      errorCode,
      bearerInResponse,
      bearerInLogs,
      bearerInMetrics,
      bearerInAudits,
    });

    console.log(`[OBS-05] ${scenario.name}: status=${resp.status} code=${errorCode} bearerLeak=${bearerInResponse || bearerInLogs || bearerInMetrics || bearerInAudits}`);
    console.log(`[OBS-05]   Response body: ${JSON.stringify(bodyJson)}`);
  }

  // ─── Analysis ────────────────────────────────────────────────────────────

  // Auth errors fire NO sinks (auth check runs before sink dispatch)
  // This is expected but means zero observability on auth failure bursts
  const anyBearerLeak = scenarioResults.some(r =>
    r.bearerInResponse || r.bearerInLogs || r.bearerInMetrics || r.bearerInAudits,
  );

  const authMissingDistinct = scenarioResults.some(r => r.name === "auth_missing" && r.errorCode === "auth_missing");
  const authInvalidDistinct = scenarioResults.some(r => r.name.includes("auth_invalid") && (r.errorCode === "auth_invalid" || r.errorCode === "auth_failed"));

  const missing: string[] = [];
  missing.push("auth_failures_not_in_sinks (auth errors bypass all sinks — no audit/metric/log for failed auth bursts)");
  if (!authMissingDistinct) missing.push("auth_missing_not_distinguished");
  if (!authInvalidDistinct) missing.push("auth_invalid_not_distinguished");
  if (anyBearerLeak) missing.push("CRITICAL_PII_LEAK: bearer_token_in_signals");

  const debuggable = authMissingDistinct && authInvalidDistinct && !anyBearerLeak;

  const result = {
    scenario: "OBS-05",
    debuggable,
    bearer_ever_in_signals: anyBearerLeak,
    auth_missing_distinct: authMissingDistinct,
    auth_invalid_distinct: authInvalidDistinct,
    auth_sinks_fired: false, // FINDING: no sinks for auth failures
    missing_signals: missing,
    scenario_results: scenarioResults,
  };

  console.log("[OBS-05] RESULT:", JSON.stringify(result, null, 2));
  if (anyBearerLeak) {
    console.error("[OBS-05] CRITICAL FAIL: bearer token leaked in signals");
    process.exit(1);
  }
  console.log("[OBS-05] PASS (bearer safe — findings noted)");
}

main().catch((err) => { console.error("[OBS-05] FATAL:", err); process.exit(1); });
