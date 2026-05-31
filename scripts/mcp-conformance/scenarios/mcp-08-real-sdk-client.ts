/**
 * MCP-08: real MCP SDK Client interop (gold standard)
 *
 * Uses `@modelcontextprotocol/sdk`'s Client + StreamableHTTPClientTransport
 * to talk to our running server. This is the only scenario that exercises
 * the official MCP SDK end-to-end. If this passes, real Anthropic Claude
 * Desktop / Inspector / any MCP-compliant agent can use our server.
 */

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Scenario, ScenarioResult } from "../runner.js";

export const scenario: Scenario = {
  id: "MCP-08",
  title: "real @modelcontextprotocol/sdk Client interop",
  async run({ host, token }): Promise<ScenarioResult> {
    const findings: string[] = [];
    const checks: Array<{ name: string; pass: boolean; detail?: string }> = [];
    const raw: any = {};

    const url = new URL(host.url);

    // Authenticated fetch — the SDK transport itself doesn't know about our
    // bearer token; we proxy via requestInit.
    const transport = new StreamableHTTPClientTransport(url, {
      requestInit: {
        headers: { Authorization: `Bearer ${token}` },
      },
    });

    const client = new Client(
      { name: "mcp-conformance-runner", version: "1.0.0" },
      { capabilities: {} },
    );

    try {
      await client.connect(transport);
      raw.connected = true;
      checks.push({ name: "client.connect() succeeded", pass: true });
    } catch (e: any) {
      raw.connected = false;
      raw.connectError = e?.message;
      checks.push({ name: "client.connect() succeeded", pass: false, detail: e?.message });
      return { pass: false, checks, findings, raw };
    }

    // listTools
    let toolsResult: any;
    try {
      toolsResult = await client.listTools();
      raw.toolsResult = { toolCount: toolsResult?.tools?.length, firstName: toolsResult?.tools?.[0]?.name };
      checks.push({
        name: "client.listTools() returned tools",
        pass: Array.isArray(toolsResult?.tools) && toolsResult.tools.length > 0,
        detail: `n=${toolsResult?.tools?.length ?? 0}`,
      });
    } catch (e: any) {
      checks.push({ name: "client.listTools() succeeded", pass: false, detail: e?.message });
      raw.listError = e?.message;
    }

    // callTool
    if (toolsResult?.tools?.length) {
      const target = toolsResult.tools.find((t: any) => t.name === "cf_zone_readiness_check") ?? toolsResult.tools[0];
      try {
        const result = await client.callTool({
          name: target.name,
          arguments: { domain_name: "example.com" },
        });
        raw.callResult = {
          tool: target.name,
          contentLen: Array.isArray(result?.content) ? result.content.length : null,
          firstType: Array.isArray(result?.content) ? result.content[0]?.type : null,
          firstTextSnippet:
            Array.isArray(result?.content) && result.content[0]?.type === "text"
              ? String(result.content[0].text).slice(0, 80)
              : null,
          isError: result?.isError,
        };
        checks.push({
          name: "client.callTool() returned content",
          pass: Array.isArray(result?.content) && result.content.length > 0,
        });
        checks.push({
          name: "callTool() content[0].type === 'text'",
          pass: result?.content?.[0]?.type === "text",
          detail: result?.content?.[0]?.type,
        });
        checks.push({
          name: "callTool() isError !== true",
          pass: result?.isError !== true,
          detail: String(result?.isError),
        });
      } catch (e: any) {
        checks.push({ name: "client.callTool() succeeded", pass: false, detail: e?.message });
        raw.callError = e?.message;
      }
    }

    // close
    try {
      await client.close();
      checks.push({ name: "client.close() did not throw", pass: true });
    } catch (e: any) {
      checks.push({ name: "client.close() did not throw", pass: false, detail: e?.message });
    }

    const pass = checks.every((c) => c.pass);
    return { pass, checks, findings, raw };
  },
};
