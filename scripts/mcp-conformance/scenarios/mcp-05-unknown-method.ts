/**
 * MCP-05: unknown method
 *
 * Calls methods we don't implement and verifies a -32601 error envelope.
 * Also verifies we don't accidentally serve resources/, prompts/, or logging/
 * surfaces (we don't advertise them in initialize.capabilities).
 */

import type { Scenario, ScenarioResult } from "../runner.js";

const UNKNOWN_METHODS = [
  "resources/list",
  "resources/read",
  "resources/subscribe",
  "prompts/list",
  "prompts/get",
  "logging/setLevel",
  "completion/complete",
  "sampling/createMessage",
  "totally/made/up",
];

export const scenario: Scenario = {
  id: "MCP-05",
  title: "unknown methods return -32601",
  async run({ host, post }): Promise<ScenarioResult> {
    const findings: string[] = [];
    const checks: Array<{ name: string; pass: boolean; detail?: string }> = [];
    const raw: any = { responses: [] };

    let i = 0;
    for (const m of UNKNOWN_METHODS) {
      i++;
      const res = await post(host.url, { jsonrpc: "2.0", id: 300 + i, method: m });
      raw.responses.push({ method: m, status: res.status, body: res.body });

      checks.push({ name: `${m} → did not crash`, pass: res.status < 500 });
      checks.push({ name: `${m} → error envelope`, pass: res.body?.error !== undefined });
      checks.push({
        name: `${m} → code === -32601`,
        pass: res.body?.error?.code === -32601,
        detail: String(res.body?.error?.code),
      });
      checks.push({
        name: `${m} → no result field`,
        pass: res.body?.result === undefined,
      });
    }

    const pass = checks.every((c) => c.pass);
    return { pass, checks, findings, raw };
  },
};
