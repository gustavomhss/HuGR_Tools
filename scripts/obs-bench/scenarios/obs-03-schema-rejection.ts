#!/usr/bin/env tsx
/**
 * OBS-03 — Schema rejection observability
 *
 * Send a request that fails Zod validation.
 * Score: do captured signals identify (which field, what was expected, what was received)?
 * PII safety: is actual user input echoed in logs (BAD) or only the field path (GOOD)?
 */

import { createObsHost, callToolRequest, PRO_TOKEN, drainSinks } from "../host.js";

async function main() {
  console.log("[OBS-03] Schema rejection observability");

  const host = createObsHost();

  // Send request with wrong type (number instead of string for domain_name)
  // AND an extra field that should be rejected by .strict()
  const req = new Request("http://localhost/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${PRO_TOKEN}`,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: "obs03-req-1",
      method: "tools/call",
      params: {
        name: "cf_zone_readiness_check",
        arguments: {
          domain_name: 12345, // WRONG TYPE — should be string
          account_id: "SECRET_ACCOUNT_ID_ABCDEF123",  // PII candidate
          _unknown_field: "should_be_rejected",  // strict schema rejection
        },
      },
    }),
  });

  host.sinks.reset();
  const resp = await host.handleRequest(req);
  await drainSinks();

  const body = await resp.json() as any;

  // ─── Analysis ────────────────────────────────────────────────────────────

  const logs = host.sinks.logs;
  const metrics = host.sinks.metrics;
  const responseStr = JSON.stringify(body);

  // Validation errors happen BEFORE sinks fire (ZodError is caught at JSON-RPC layer)
  // so there are NO log/metric/audit entries for schema rejections.

  // Field identification: does the error message name the bad field?
  const errorMessage: string = body?.error?.message ?? "";
  const fieldPathInError = errorMessage.includes("domain_name") || errorMessage.includes("_unknown_field");

  // PII safety: is the actual bad value (12345) echoed in the error response?
  const piiLeakValue = responseStr.includes("12345");
  // The string "SECRET_ACCOUNT_ID_ABCDEF123" should NOT appear in the error
  const piiLeakAccountId = responseStr.includes("SECRET_ACCOUNT_ID_ABCDEF123");

  // What error code?
  const errorCode = body?.error?.code;
  const isSchemaError = errorCode === -32602;

  // Are there any log/metric/audit entries for this rejected request?
  const sinksFiredForSchemaError = logs.length > 0 || metrics.length > 0;

  console.log("[OBS-03] HTTP status:", resp.status);
  console.log("[OBS-03] Error message:", errorMessage);
  console.log("[OBS-03] Error code:", errorCode);
  console.log("[OBS-03] Field path in error:", fieldPathInError);
  console.log("[OBS-03] PII leak (value echoed):", piiLeakValue);
  console.log("[OBS-03] PII leak (account ID echoed):", piiLeakAccountId);
  console.log("[OBS-03] Sinks fired for schema error:", sinksFiredForSchemaError);
  console.log("[OBS-03] Log entries:", logs.length, "(expected: 0 — schema errors bypass sinks)");
  console.log("[OBS-03] Metrics:", metrics.length, "(expected: 0)");
  console.log("[OBS-03] Full response:", JSON.stringify(body, null, 2));

  const missing: string[] = [];
  if (sinksFiredForSchemaError === false) {
    missing.push("schema_rejection_not_in_audit_sink (silent for audit/metrics — SRE cannot count schema errors)");
    missing.push("schema_rejection_not_in_metrics (no tool_errors counter for 4xx schema failures)");
  }
  if (!fieldPathInError) missing.push("field_path_not_in_error_message");

  // PII safety is a PASS if no raw values leaked
  const piiSafe = !piiLeakValue && !piiLeakAccountId;

  const debuggable = fieldPathInError && resp.status === 400 && isSchemaError;

  const result = {
    scenario: "OBS-03",
    debuggable,
    pii_safe: piiSafe,
    field_path_in_error: fieldPathInError,
    raw_value_echoed_in_error: piiLeakValue,
    account_id_echoed: piiLeakAccountId,
    sinks_fired_for_schema_rejection: sinksFiredForSchemaError,
    error_code: errorCode,
    missing_signals: missing,
    http_status: resp.status,
  };

  console.log("[OBS-03] RESULT:", JSON.stringify(result, null, 2));
  console.log("[OBS-03] PASS (collected signals — findings noted)");
}

main().catch((err) => { console.error("[OBS-03] FATAL:", err); process.exit(1); });
