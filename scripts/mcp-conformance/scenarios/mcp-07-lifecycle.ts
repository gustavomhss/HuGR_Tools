/**
 * MCP-07: connection lifecycle
 *
 * Verifies a clean sequence: initialize → notifications/initialized →
 * tools/list → tools/call → (close). Since HTTP is stateless from the server's
 * perspective, "close" just means: subsequent requests after a "cooldown"
 * still succeed (no zombie state). Also confirms our server doesn't depend on
 * a persisted session — requests are independent.
 */

import type { Scenario, ScenarioResult } from "../runner.js";

export const scenario: Scenario = {
  id: "MCP-07",
  title: "lifecycle (initialize → list → call → close)",
  async run({ host, post }): Promise<ScenarioResult> {
    const findings: string[] = [];
    const checks: Array<{ name: string; pass: boolean; detail?: string }> = [];
    const raw: any = { steps: [] };

    const init = await post(host.url, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "lc", version: "0" } },
    });
    raw.steps.push({ step: "initialize", status: init.status });
    checks.push({ name: "initialize OK", pass: init.status === 200 && init.body?.result });

    const notif = await post(host.url, { jsonrpc: "2.0", method: "notifications/initialized" });
    raw.steps.push({ step: "notifications/initialized", status: notif.status });
    checks.push({ name: "notifications/initialized accepted", pass: notif.status < 500 });

    const list = await post(host.url, { jsonrpc: "2.0", id: 2, method: "tools/list" });
    raw.steps.push({ step: "tools/list", status: list.status, n: list.body?.result?.tools?.length });
    checks.push({ name: "tools/list OK", pass: list.status === 200 && Array.isArray(list.body?.result?.tools) });

    const firstTool = list.body?.result?.tools?.[0];
    const call = await post(host.url, {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: firstTool?.name ?? "cf_zone_readiness_check", arguments: { domain_name: "ex.com" } },
    });
    raw.steps.push({ step: "tools/call", status: call.status });
    checks.push({ name: "tools/call OK", pass: call.status === 200 && call.body?.result?.content });

    // "Close" — there's no MCP HTTP close handshake. We just verify a subsequent
    // request still works (no per-request leaked state).
    const reInit = await post(host.url, {
      jsonrpc: "2.0",
      id: 4,
      method: "initialize",
      params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "lc2", version: "0" } },
    });
    raw.steps.push({ step: "reinitialize", status: reInit.status });
    checks.push({ name: "post-close re-init works (stateless HTTP)", pass: reInit.status === 200 });

    const pass = checks.every((c) => c.pass);
    return { pass, checks, findings, raw };
  },
};
