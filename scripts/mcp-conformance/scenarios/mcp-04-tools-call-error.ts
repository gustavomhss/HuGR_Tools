/**
 * MCP-04: tools/call invalid params
 *
 * Spec: per MCP 2024-11-05, an invalid `tools/call` invocation should produce
 * either a JSON-RPC error envelope (code -32602 for "invalid params") OR an
 * application-level result with `isError: true` (the spec explicitly endorses
 * the latter for "tool execution errors"; -32602 for "protocol-level errors
 * in arguments"). We accept both, but flag inconsistencies.
 */

import type { Scenario, ScenarioResult } from "../runner.js";

export const scenario: Scenario = {
  id: "MCP-04",
  title: "tools/call invalid params",
  async run({ host, post }): Promise<ScenarioResult> {
    const findings: string[] = [];
    const checks: Array<{ name: string; pass: boolean; detail?: string }> = [];
    const raw: any = {};

    // Case A: missing required `domain_name`
    const missingReq = await post(host.url, {
      jsonrpc: "2.0",
      id: 201,
      method: "tools/call",
      params: { name: "cf_zone_readiness_check", arguments: {} },
    });
    raw.missingRequired = { status: missingReq.status, body: missingReq.body };

    // Server didn't crash (status < 500)
    checks.push({ name: "[missing-required] server did not crash", pass: missingReq.status < 500, detail: String(missingReq.status) });

    const hasError = missingReq.body?.error !== undefined;
    const hasResult = missingReq.body?.result !== undefined;
    const isError = missingReq.body?.result?.isError === true;
    checks.push({
      name: "[missing-required] response is error envelope OR isError:true",
      pass: hasError || isError,
      detail: hasError ? "error envelope" : isError ? "isError:true" : "neither (!)",
    });

    if (hasError) {
      // JSON-RPC: error.code must be a number
      checks.push({
        name: "[missing-required] error.code is integer",
        pass: typeof missingReq.body.error.code === "number" && Number.isInteger(missingReq.body.error.code),
        detail: String(missingReq.body.error.code),
      });
      checks.push({
        name: "[missing-required] error.code === -32602 (invalid params) per spec",
        pass: missingReq.body.error.code === -32602,
        detail: String(missingReq.body.error.code),
      });
      checks.push({
        name: "[missing-required] error.message is non-empty string",
        pass: typeof missingReq.body.error.message === "string" && missingReq.body.error.message.length > 0,
      });
    }

    // Case B: extra unknown field — server schemas are .strict(), so additional fields should fail.
    const extraFields = await post(host.url, {
      jsonrpc: "2.0",
      id: 202,
      method: "tools/call",
      params: { name: "cf_zone_readiness_check", arguments: { domain_name: "ex.com", evil: true, x: 1 } },
    });
    raw.extraFields = { status: extraFields.status, body: extraFields.body };

    checks.push({ name: "[extra-fields] server did not crash", pass: extraFields.status < 500 });
    const extraIsError =
      extraFields.body?.error !== undefined ||
      extraFields.body?.result?.isError === true;
    checks.push({
      name: "[extra-fields] strict schema rejects extra args",
      pass: extraIsError,
      detail: extraFields.body?.error?.message ?? JSON.stringify(extraFields.body?.result),
    });

    // Case C: wrong type — domain_name is supposed to be string
    const wrongType = await post(host.url, {
      jsonrpc: "2.0",
      id: 203,
      method: "tools/call",
      params: { name: "cf_zone_readiness_check", arguments: { domain_name: 12345 } },
    });
    raw.wrongType = { status: wrongType.status, body: wrongType.body };

    checks.push({ name: "[wrong-type] server did not crash", pass: wrongType.status < 500 });
    const wrongTypeIsError =
      wrongType.body?.error !== undefined ||
      wrongType.body?.result?.isError === true;
    checks.push({ name: "[wrong-type] rejected", pass: wrongTypeIsError });

    // Spec note: -32602 is preferred over -32000 for "invalid params" specifically.
    if (hasError && missingReq.body.error.code !== -32602) {
      findings.push(
        `tools/call with missing required argument returned error code ${missingReq.body.error.code} — spec recommends -32602 for invalid params`,
      );
    }

    const pass = checks.every((c) => c.pass);
    return { pass, checks, findings, raw };
  },
};
