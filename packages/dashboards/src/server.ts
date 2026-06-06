// hugr-datadog-dashboards MCP server — thin composition over @hugr/kernel.
// Lifecycle: CORS → identity → tool dispatch → handler → result.

import { createServer, createHealthHandler } from "@hugr/kernel/mcp";
import { hugrAuthIdentity } from "@hugr/kernel/identity";
import { ToolExecutionError } from "@hugr/kernel/formatter";
import { DatadogClient } from "./adapter/client.js";
import { tools } from "./manifest.js";

// BYOK: each caller brings their OWN Datadog credentials per request, via headers.
// There is deliberately NO env-key fallback — a worker-stored key would serve the
// your Datadog data to every authenticated user, so a missing header fails
// closed instead.
const identity = hugrAuthIdentity({
  headerName: "Authorization",
  providerHeaders: ["DD-API-KEY", "DD-APPLICATION-KEY", "DD-SITE"],
});

export const server = createServer<DatadogClient>({
  name: "hugr-datadog-dashboards",
  corsOrigins: [],
  corsHeaders: ["DD-API-KEY", "DD-APPLICATION-KEY", "DD-SITE"],
  preAuthGate: true, // per-IP pre-auth flood ceiling (300/60s) before the auth/introspect cost
  version: "1.0.0",
  identity,
  tools,
  buildProvider: (user) => {
    const h = (user.extras as { providerHeaders?: Record<string, string> } | undefined)?.providerHeaders ?? {};
    const apiKey = h["DD-API-KEY"];
    const appKey = h["DD-APPLICATION-KEY"];
    if (!apiKey || !appKey) {
      throw new ToolExecutionError(
        "auth_missing",
        "Missing Datadog credentials.",
        "Include 'DD-API-KEY' and 'DD-APPLICATION-KEY' request headers (and optional 'DD-SITE', e.g. us5.datadoghq.com).",
      );
    }
    const site = h["DD-SITE"] || undefined;
    return new DatadogClient({ apiKey, appKey, site });
  },
});

export const { handleRequest, listTools } = server;

const health = createHealthHandler({
  name: "hugr-datadog-dashboards",
  version: "1.0.0",
  toolCount: 12,
});

async function routedFetch(request: Request, env: unknown, ctx?: unknown): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === "/healthz" || url.pathname === "/health") {
    return health(request);
  }
  return handleRequest(request, env as Record<string, unknown>);
}

// CF Worker default export — required by wrangler to bind the fetch handler.
export default {
  fetch: routedFetch,
};
