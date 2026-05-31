/**
 * MCP-10: JSON-RPC batch request behaviour
 *
 * JSON-RPC 2.0 §6 says batch is OPTIONAL. MCP 2025-03-26 explicitly removed
 * batch as a requirement. We document what we do — either response shape is
 * acceptable as long as we don't crash and we behave consistently.
 *
 * Pass criteria: server returns either a single JSON-RPC error envelope
 * (no batch support) or an array of envelopes (batch support). MUST NOT crash.
 */

import type { Scenario, ScenarioResult } from "../runner.js";

export const scenario: Scenario = {
  id: "MCP-10",
  title: "JSON-RPC batch (optional in spec)",
  async run({ host, post }): Promise<ScenarioResult> {
    const findings: string[] = [];
    const checks: Array<{ name: string; pass: boolean; detail?: string }> = [];
    const raw: any = {};

    const batchBody = [
      { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
      { jsonrpc: "2.0", id: 2, method: "tools/list" },
      { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "cf_zone_readiness_check", arguments: { domain_name: "batch.example.com" } } },
    ];

    const res = await post(host.url, batchBody);
    raw.status = res.status;
    raw.body = res.body;

    checks.push({ name: "server did not crash", pass: res.status < 500 });

    if (Array.isArray(res.body)) {
      // Server supports batch
      raw.behaviour = "supported";
      checks.push({ name: "batch response is array", pass: true, detail: `len=${res.body.length}` });
      checks.push({ name: "all envelopes have jsonrpc=2.0", pass: res.body.every((e: any) => e?.jsonrpc === "2.0") });
      const idsEchoed = res.body.map((e: any) => e?.id);
      checks.push({ name: "all request ids echoed", pass: JSON.stringify(idsEchoed.sort()) === JSON.stringify([1, 2, 3]) });
      findings.push("server supports JSON-RPC 2.0 batch requests");
    } else if (res.body?.error) {
      // Server rejects batch with a single error envelope — also acceptable
      raw.behaviour = "rejected";
      checks.push({
        name: "batch rejected with JSON-RPC error envelope (acceptable)",
        pass: typeof res.body.error?.code === "number",
        detail: `code=${res.body.error?.code}, msg=${res.body.error?.message}`,
      });
      findings.push(
        `server does NOT support JSON-RPC 2.0 batch (returned error code ${res.body.error?.code}: "${res.body.error?.message}") — explicit rejection is acceptable per MCP 2025-03-26 spec`,
      );
    } else {
      checks.push({
        name: "batch returns array OR error envelope",
        pass: false,
        detail: `got: ${JSON.stringify(res.body).slice(0, 120)}`,
      });
      findings.push("server returns unexpected response shape for batch — neither array nor error");
    }

    const pass = checks.every((c) => c.pass);
    return { pass, checks, findings, raw };
  },
};
