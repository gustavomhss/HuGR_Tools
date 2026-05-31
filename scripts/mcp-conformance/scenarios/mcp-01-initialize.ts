/**
 * MCP-01: initialize handshake
 *
 * Sends the spec-mandated `initialize` request and verifies that the response
 * matches the MCP 2024-11-05 result shape exactly:
 *   { protocolVersion, capabilities, serverInfo: { name, version } }
 */

import type { Scenario, ScenarioResult } from "../runner.js";

export const scenario: Scenario = {
  id: "MCP-01",
  title: "initialize handshake",
  async run({ host, post }): Promise<ScenarioResult> {
    const findings: string[] = [];
    const checks: Array<{ name: string; pass: boolean; detail?: string }> = [];

    const res = await post(host.url, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "mcp-conformance", version: "0.0.1" },
      },
    });

    checks.push({ name: "HTTP 200", pass: res.status === 200, detail: `got ${res.status}` });
    checks.push({ name: "jsonrpc=2.0", pass: res.body?.jsonrpc === "2.0", detail: String(res.body?.jsonrpc) });
    checks.push({ name: "id echoed", pass: res.body?.id === 1, detail: String(res.body?.id) });
    checks.push({ name: "result present", pass: typeof res.body?.result === "object" && res.body?.result !== null });

    const result = res.body?.result ?? {};
    checks.push({
      name: "protocolVersion === 2024-11-05",
      pass: result.protocolVersion === "2024-11-05",
      detail: String(result.protocolVersion),
    });
    checks.push({
      name: "serverInfo.name is non-empty string",
      pass: typeof result?.serverInfo?.name === "string" && result.serverInfo.name.length > 0,
      detail: String(result?.serverInfo?.name),
    });
    checks.push({
      name: "serverInfo.version is non-empty string",
      pass: typeof result?.serverInfo?.version === "string" && result.serverInfo.version.length > 0,
      detail: String(result?.serverInfo?.version),
    });
    checks.push({
      name: "capabilities is object",
      pass: typeof result?.capabilities === "object" && result.capabilities !== null,
    });
    checks.push({
      name: "capabilities.tools advertised (server has tools)",
      pass: typeof result?.capabilities?.tools === "object",
      detail: JSON.stringify(result?.capabilities),
    });

    // Spec MUST: result must contain exactly { protocolVersion, capabilities, serverInfo }.
    const allowed = new Set(["protocolVersion", "capabilities", "serverInfo", "instructions", "_meta"]);
    const extras = Object.keys(result).filter((k) => !allowed.has(k));
    checks.push({
      name: "no extra top-level fields in result",
      pass: extras.length === 0,
      detail: extras.length ? `extra: ${extras.join(",")}` : "none",
    });

    if (extras.length > 0) {
      findings.push(`initialize result contains non-spec fields: ${extras.join(", ")}`);
    }

    const pass = checks.every((c) => c.pass);
    return {
      pass,
      checks,
      findings,
      raw: { request: { method: "initialize" }, response: res.body },
    };
  },
};
