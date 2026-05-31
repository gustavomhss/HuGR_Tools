/**
 * MCP-09: MCP Inspector compatibility
 *
 * MCP Inspector (https://modelcontextprotocol.io/inspector) is a reference
 * tool published by Anthropic for debugging MCP servers. It speaks the same
 * Streamable HTTP transport as MCP-08, so the gold standard for Inspector
 * compatibility *is* MCP-08.
 *
 * This scenario simulates the Inspector's documented request patterns
 * (see https://modelcontextprotocol.io/docs/tools/inspector) using raw HTTP:
 *
 *   1. POST initialize with Inspector-style headers (Accept includes SSE)
 *   2. POST notifications/initialized
 *   3. POST tools/list
 *   4. POST tools/call
 *
 * Pass criteria: each request returns a parseable JSON-RPC response.
 */

import type { Scenario, ScenarioResult } from "../runner.js";

const INSPECTOR_HEADERS = {
  "Content-Type": "application/json",
  Accept: "application/json, text/event-stream",
  "User-Agent": "mcp-inspector/0.x (simulated)",
};

export const scenario: Scenario = {
  id: "MCP-09",
  title: "Inspector-style request patterns",
  async run({ host, token }): Promise<ScenarioResult> {
    const findings: string[] = [];
    const checks: Array<{ name: string; pass: boolean; detail?: string }> = [];
    const raw: any = { steps: [] };

    const fetchJson = async (msg: any) => {
      const r = await fetch(host.url, {
        method: "POST",
        headers: { ...INSPECTOR_HEADERS, Authorization: `Bearer ${token}` },
        body: JSON.stringify(msg),
      });
      const ct = r.headers.get("content-type") ?? "";
      const text = await r.text();
      const body = ct.includes("application/json") && text ? JSON.parse(text) : null;
      return { status: r.status, contentType: ct, body };
    };

    const init = await fetchJson({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "inspector", version: "0.x" } },
    });
    raw.steps.push({ step: "initialize", ...init });
    checks.push({ name: "initialize → 200 + JSON", pass: init.status === 200 && !!init.body?.result });
    checks.push({
      name: "Content-Type is application/json (Inspector accepts SSE OR JSON)",
      pass: init.contentType.includes("application/json"),
      detail: init.contentType,
    });

    const ack = await fetchJson({ jsonrpc: "2.0", method: "notifications/initialized" });
    raw.steps.push({ step: "notifications/initialized", ...ack });
    checks.push({ name: "notifications/initialized accepted", pass: ack.status < 500 });

    const list = await fetchJson({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    raw.steps.push({ step: "tools/list", n: list.body?.result?.tools?.length });
    checks.push({
      name: "tools/list → tools[]",
      pass: Array.isArray(list.body?.result?.tools) && list.body.result.tools.length > 0,
    });

    const tool = list.body?.result?.tools?.[0];
    if (tool) {
      const call = await fetchJson({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "cf_zone_readiness_check",
          arguments: { domain_name: "inspector.example.com" },
        },
      });
      raw.steps.push({ step: "tools/call", status: call.status, isError: call.body?.result?.isError });
      checks.push({
        name: "tools/call returns content",
        pass: Array.isArray(call.body?.result?.content) && call.body.result.content.length > 0,
      });
    }

    raw.howToRun = [
      "1. Boot the conformance host: PORT=8788 tsx scripts/mcp-conformance/host.ts",
      "2. Install Inspector: npx @modelcontextprotocol/inspector",
      "3. In Inspector, set transport=Streamable HTTP, URL=http://127.0.0.1:8788/",
      "4. Add header 'Authorization: Bearer <PRO_TOKEN logged by host>'",
      "5. Click Connect → List Tools → pick cf_zone_readiness_check → Call",
    ].join("\n");

    const pass = checks.every((c) => c.pass);
    return { pass, checks, findings, raw };
  },
};
