// hugr-datadog-dashboards MCP server — thin composition over @hugr/kernel.
// Lifecycle: CORS → identity → tool dispatch → handler → result.

import { createServer, createHealthHandler } from "@hugr/kernel/mcp";
import { inlineJwtIdentity } from "@hugr/kernel/identity";
import { ToolExecutionError } from "@hugr/kernel/formatter";
import { DatadogClient } from "./adapter/client.js";
import { tools } from "./manifest.js";

const identity = inlineJwtIdentity({
  headerName: "Authorization",
});

export const server = createServer<DatadogClient>({
  name: "hugr-datadog-dashboards",
  corsOrigins: [],
  version: "1.0.0",
  identity,
  tools,
  buildProvider: (_user, env) => {
    const apiKey = typeof env["DATADOG_API_KEY"] === "string" ? (env["DATADOG_API_KEY"] as string) : undefined;
    const appKey = typeof env["DATADOG_APP_KEY"] === "string" ? (env["DATADOG_APP_KEY"] as string) : undefined;
    if (!apiKey || !appKey) {
      throw new ToolExecutionError(
        "auth_missing",
        "Missing Datadog credentials.",
        "Set DATADOG_API_KEY and DATADOG_APP_KEY env vars.",
      );
    }
    const site = typeof env["DATADOG_SITE"] === "string" ? (env["DATADOG_SITE"] as string) : undefined;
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
