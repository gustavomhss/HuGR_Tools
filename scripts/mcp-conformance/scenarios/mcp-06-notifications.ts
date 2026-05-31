/**
 * MCP-06: notifications
 *
 * MCP 2024-11-05 defines several notifications: client → server (e.g.
 * `notifications/initialized` sent right after `initialize`), and server →
 * client (e.g. `notifications/tools/list_changed`).
 *
 * For the HTTP transport our server uses, server-to-client notifications would
 * require either Streamable HTTP (SSE) or WebSocket. We only implement
 * request/response. This scenario verifies:
 *   - We accept `notifications/initialized` (per spec MUST)
 *   - We do not advertise listChanged capability (we don't push notifications)
 *   - We don't crash on an unrecognised notification
 */

import type { Scenario, ScenarioResult } from "../runner.js";

export const scenario: Scenario = {
  id: "MCP-06",
  title: "notifications",
  async run({ host, post }): Promise<ScenarioResult> {
    const findings: string[] = [];
    const checks: Array<{ name: string; pass: boolean; detail?: string }> = [];
    const raw: any = {};

    // 1. initialize then send notifications/initialized.
    // Per spec notifications carry NO id field — they're fire-and-forget.
    const initRes = await post(host.url, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "c", version: "0" } },
    });
    raw.init = initRes.body;

    const cap = initRes.body?.result?.capabilities ?? {};
    // We should NOT advertise listChanged for tools unless we actually push it.
    const advertisesToolsListChanged = cap?.tools?.listChanged === true;
    checks.push({
      name: "server does not advertise tools.listChanged (we never push)",
      pass: !advertisesToolsListChanged,
      detail: JSON.stringify(cap),
    });

    // 2. Send notifications/initialized (NO id — proper notification).
    const notifyRes = await post(host.url, {
      jsonrpc: "2.0",
      method: "notifications/initialized",
    });
    raw.initialized = { status: notifyRes.status, body: notifyRes.body };

    // Per JSON-RPC 2.0 §4.1, a server MUST NOT reply to a notification.
    // Our server currently returns a response body for it (id will be null).
    // Inspect this carefully.
    checks.push({ name: "notifications/initialized did not crash", pass: notifyRes.status < 500 });

    // The strict-spec check: was a response body returned at all?
    // JSON-RPC 2.0: notifications get NO response.
    const hasJsonBody = notifyRes.body !== null && notifyRes.body !== undefined && Object.keys(notifyRes.body).length > 0;
    checks.push({
      name: "notifications get no response body (JSON-RPC §4.1)",
      pass: !hasJsonBody,
      detail: hasJsonBody ? JSON.stringify(notifyRes.body).slice(0, 120) : "empty",
    });

    if (hasJsonBody) {
      findings.push(
        "server returns a JSON-RPC response body for `notifications/initialized` — per JSON-RPC 2.0 §4.1 notifications (no id) must receive no response",
      );
    }

    // 3. Unknown notification — server must not crash, must not respond.
    const unknownNotify = await post(host.url, {
      jsonrpc: "2.0",
      method: "notifications/unknown_thing",
    });
    raw.unknown = { status: unknownNotify.status, body: unknownNotify.body };
    checks.push({ name: "unknown notification did not crash", pass: unknownNotify.status < 500 });

    // Note: this scenario does NOT test server→client notifications because
    // our transport is request/response only — that's documented in raw.
    raw.note = "HTTP transport is request/response only; server→client notifications would require SSE or WebSocket.";

    const pass = checks.every((c) => c.pass);
    return { pass, checks, findings, raw };
  },
};
